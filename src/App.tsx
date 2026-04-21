import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

type IntervalType = 'work' | 'break'

type IntervalBlock = {
  id: string
  type: IntervalType
  minutes: number
}

type Task = {
  id: string
  title: string
  blockIndexes: number[]
  completedSteps: number
  completed: boolean
}

type AlarmOption = 'softBell' | 'warmChime' | 'woodBlock'

type PersistedState = {
  intervals: IntervalBlock[]
  tasks: Task[]
  activeTaskId: string | null
  timeLeft: number
  alarm: AlarmOption
}

const DEFAULT_INTERVALS: IntervalBlock[] = [
  { id: 'work-1', type: 'work', minutes: 25 },
  { id: 'break-1', type: 'break', minutes: 5 },
  { id: 'work-2', type: 'work', minutes: 20 },
  { id: 'break-2', type: 'break', minutes: 10 },
]

const STORAGE_KEYS = ['custom-pomodoro:state:v2', 'custom-pomodoro:state:v1']
const STORAGE_KEY = STORAGE_KEYS[0]

const ALARM_LABELS: Record<AlarmOption, string> = {
  softBell: 'Soft Bell',
  warmChime: 'Warm Chime',
  woodBlock: 'Wood Block',
}

function createId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`
}

function formatClock(totalSeconds: number) {
  const safeSeconds = Math.max(0, totalSeconds)
  const minutes = Math.floor(safeSeconds / 60)
  const seconds = safeSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function isIntervalType(value: unknown): value is IntervalType {
  return value === 'work' || value === 'break'
}

function isAlarmOption(value: unknown): value is AlarmOption {
  return value === 'softBell' || value === 'warmChime' || value === 'woodBlock'
}

function getAllIntervalIndexes(intervalCount: number) {
  return Array.from({ length: intervalCount }, (_, index) => index)
}

function getCurrentStepIndex(task: Task) {
  if (task.blockIndexes.length === 0) {
    return 0
  }

  return Math.min(task.completedSteps, task.blockIndexes.length - 1)
}

function getStepDurationSeconds(task: Task, intervals: IntervalBlock[]) {
  if (task.completed || task.blockIndexes.length === 0) {
    return 0
  }

  const stepIndex = getCurrentStepIndex(task)
  const blockIndex = task.blockIndexes[stepIndex]
  const minutes = intervals[blockIndex]?.minutes ?? DEFAULT_INTERVALS[0].minutes
  return minutes * 60
}

function chooseActiveTaskId(currentId: string | null, tasks: Task[]) {
  if (currentId && tasks.some((task) => task.id === currentId)) {
    return currentId
  }

  return tasks.find((task) => !task.completed)?.id ?? tasks[0]?.id ?? null
}

function normalizeTasksForIntervals(tasks: Task[], intervalCount: number) {
  const fullSequence = getAllIntervalIndexes(intervalCount)

  return tasks
    .map((task) => ({
      ...task,
      blockIndexes: fullSequence,
      completedSteps: 0,
      completed: false,
    }))
}

function parseIntervals(value: unknown): IntervalBlock[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    return null
  }

  const intervals: IntervalBlock[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      return null
    }

    const record = item as Record<string, unknown>
    if (
      typeof record.id !== 'string' ||
      !isIntervalType(record.type) ||
      typeof record.minutes !== 'number' ||
      !Number.isFinite(record.minutes)
    ) {
      return null
    }

    intervals.push({
      id: record.id,
      type: record.type,
      minutes: Math.min(180, Math.max(1, Math.floor(record.minutes))),
    })
  }

  return intervals
}

function parseTasks(value: unknown, intervalCount: number): Task[] {
  if (!Array.isArray(value)) {
    return []
  }

  const fullSequence = getAllIntervalIndexes(intervalCount)

  return value
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null
      }

      const record = item as Record<string, unknown>
      if (typeof record.id !== 'string' || typeof record.title !== 'string') {
        return null
      }

      const persistedSteps =
        typeof record.completedSteps === 'number' && Number.isFinite(record.completedSteps)
          ? Math.max(0, Math.floor(record.completedSteps))
          : record.completed === true
            ? fullSequence.length
            : 0

      const completedSteps = Math.min(persistedSteps, fullSequence.length)

      return {
        id: record.id,
        title: record.title,
        blockIndexes: fullSequence,
        completedSteps,
        completed: completedSteps >= fullSequence.length,
      }
    })
    .filter((task): task is Task => task !== null)
}

function parsePersistedRecord(record: Record<string, unknown>): PersistedState | null {
  const intervals = parseIntervals(record.intervals)
  if (!intervals) {
    return null
  }

  const tasks = parseTasks(record.tasks, intervals.length)
  const activeTaskId =
    typeof record.activeTaskId === 'string' &&
    tasks.some((task) => task.id === record.activeTaskId)
      ? record.activeTaskId
      : chooseActiveTaskId(null, tasks)

  const activeTask = activeTaskId
    ? tasks.find((task) => task.id === activeTaskId) ?? null
    : null
  const maxTimeLeft = activeTask
    ? getStepDurationSeconds(activeTask, intervals)
    : intervals[0].minutes * 60

  const rawTimeLeft =
    typeof record.timeLeft === 'number' && Number.isFinite(record.timeLeft)
      ? Math.max(0, Math.floor(record.timeLeft))
      : maxTimeLeft

  return {
    intervals,
    tasks,
    activeTaskId,
    timeLeft: Math.min(rawTimeLeft, maxTimeLeft),
    alarm: isAlarmOption(record.alarm) ? record.alarm : 'softBell',
  }
}

function readPersistedState(): PersistedState | null {
  if (typeof window === 'undefined') {
    return null
  }

  for (const key of STORAGE_KEYS) {
    const raw = window.localStorage.getItem(key)
    if (!raw) {
      continue
    }

    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') {
        continue
      }

      const state = parsePersistedRecord(parsed as Record<string, unknown>)
      if (state) {
        return state
      }
    } catch {
      continue
    }
  }

  return null
}

const INITIAL_PERSISTED_STATE = readPersistedState()

function App() {
  const initialIntervals = INITIAL_PERSISTED_STATE?.intervals ?? DEFAULT_INTERVALS
  const initialTasks = INITIAL_PERSISTED_STATE?.tasks ?? []
  const initialActiveTaskId =
    INITIAL_PERSISTED_STATE?.activeTaskId ?? chooseActiveTaskId(null, initialTasks)
  const initialActiveTask = initialActiveTaskId
    ? initialTasks.find((task) => task.id === initialActiveTaskId) ?? null
    : null

  const [intervals, setIntervals] = useState<IntervalBlock[]>(initialIntervals)
  const [tasks, setTasks] = useState<Task[]>(initialTasks)
  const [activeTaskId, setActiveTaskId] = useState<string | null>(initialActiveTaskId)
  const [timeLeft, setTimeLeft] = useState(
    INITIAL_PERSISTED_STATE?.timeLeft ??
      (initialActiveTask
        ? getStepDurationSeconds(initialActiveTask, initialIntervals)
        : initialIntervals[0].minutes * 60),
  )
  const [isRunning, setIsRunning] = useState(false)

  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [alarm, setAlarm] = useState<AlarmOption>(
    INITIAL_PERSISTED_STATE?.alarm ?? 'softBell',
  )

  const audioContextRef = useRef<AudioContext | null>(null)

  const activeTask = useMemo(
    () => tasks.find((task) => task.id === activeTaskId) ?? null,
    [activeTaskId, tasks],
  )

  const activeStepIndex = activeTask ? getCurrentStepIndex(activeTask) : 0
  const activeBlockIndex = activeTask?.blockIndexes[activeStepIndex] ?? 0
  const activeBlock = intervals[activeBlockIndex] ?? intervals[0]

  const completedTasks = useMemo(
    () => tasks.filter((task) => task.completed).length,
    [tasks],
  )

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    const snapshot: PersistedState = {
      intervals,
      tasks,
      activeTaskId,
      timeLeft,
      alarm,
    }

    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
    } catch {
      return
    }
  }, [activeTaskId, alarm, intervals, tasks, timeLeft])

  const ensureAudioContext = useCallback(async () => {
    if (!audioContextRef.current) {
      audioContextRef.current = new AudioContext()
    }

    if (audioContextRef.current.state === 'suspended') {
      await audioContextRef.current.resume()
    }

    return audioContextRef.current
  }, [])

  const playTone = useCallback(
    (
      ctx: AudioContext,
      {
        frequency,
        start,
        duration,
        type,
        peakGain,
      }: {
        frequency: number
        start: number
        duration: number
        type: OscillatorType
        peakGain: number
      },
    ) => {
      const oscillator = ctx.createOscillator()
      const gainNode = ctx.createGain()

      oscillator.type = type
      oscillator.frequency.setValueAtTime(frequency, start)

      gainNode.gain.setValueAtTime(0.0001, start)
      gainNode.gain.exponentialRampToValueAtTime(peakGain, start + 0.02)
      gainNode.gain.exponentialRampToValueAtTime(0.0001, start + duration)

      oscillator.connect(gainNode)
      gainNode.connect(ctx.destination)

      oscillator.start(start)
      oscillator.stop(start + duration + 0.02)
    },
    [],
  )

  const playAlarm = useCallback(
    async (sound: AlarmOption) => {
      const ctx = await ensureAudioContext()
      const now = ctx.currentTime + 0.02

      if (sound === 'softBell') {
        playTone(ctx, {
          frequency: 660,
          start: now,
          duration: 0.8,
          type: 'sine',
          peakGain: 0.11,
        })
        playTone(ctx, {
          frequency: 880,
          start: now + 0.65,
          duration: 0.9,
          type: 'sine',
          peakGain: 0.1,
        })
        playTone(ctx, {
          frequency: 660,
          start: now + 1.35,
          duration: 0.85,
          type: 'sine',
          peakGain: 0.1,
        })
        playTone(ctx, {
          frequency: 990,
          start: now + 1.95,
          duration: 0.95,
          type: 'sine',
          peakGain: 0.095,
        })
        playTone(ctx, {
          frequency: 740,
          start: now + 2.7,
          duration: 0.95,
          type: 'sine',
          peakGain: 0.095,
        })
        return
      }

      if (sound === 'warmChime') {
        playTone(ctx, {
          frequency: 523.25,
          start: now,
          duration: 0.85,
          type: 'triangle',
          peakGain: 0.115,
        })
        playTone(ctx, {
          frequency: 659.25,
          start: now + 0.52,
          duration: 0.95,
          type: 'triangle',
          peakGain: 0.105,
        })
        playTone(ctx, {
          frequency: 783.99,
          start: now + 1.1,
          duration: 1.05,
          type: 'triangle',
          peakGain: 0.1,
        })
        playTone(ctx, {
          frequency: 659.25,
          start: now + 1.85,
          duration: 0.95,
          type: 'triangle',
          peakGain: 0.095,
        })
        playTone(ctx, {
          frequency: 523.25,
          start: now + 2.45,
          duration: 1,
          type: 'triangle',
          peakGain: 0.09,
        })
        return
      }

      playTone(ctx, {
        frequency: 240,
        start: now,
        duration: 0.28,
        type: 'square',
        peakGain: 0.07,
      })
      playTone(ctx, {
        frequency: 310,
        start: now + 0.38,
        duration: 0.28,
        type: 'square',
        peakGain: 0.066,
      })
      playTone(ctx, {
        frequency: 240,
        start: now + 0.95,
        duration: 0.28,
        type: 'square',
        peakGain: 0.07,
      })
      playTone(ctx, {
        frequency: 320,
        start: now + 1.32,
        duration: 0.3,
        type: 'square',
        peakGain: 0.066,
      })
      playTone(ctx, {
        frequency: 250,
        start: now + 1.95,
        duration: 0.3,
        type: 'square',
        peakGain: 0.068,
      })
      playTone(ctx, {
        frequency: 340,
        start: now + 2.34,
        duration: 0.32,
        type: 'square',
        peakGain: 0.066,
      })
    },
    [ensureAudioContext, playTone],
  )

  useEffect(() => {
    return () => {
      if (audioContextRef.current) {
        void audioContextRef.current.close()
      }
    }
  }, [])

  const completeCurrentStep = () => {
    if (!activeTask || activeTask.completed) {
      return
    }

    const nextCompletedSteps = Math.min(
      activeTask.blockIndexes.length,
      activeTask.completedSteps + 1,
    )
    const isTaskComplete = nextCompletedSteps >= activeTask.blockIndexes.length

    setTasks((prevTasks) =>
      prevTasks.map((task) =>
        task.id === activeTask.id
          ? {
              ...task,
              completedSteps: nextCompletedSteps,
              completed: isTaskComplete,
            }
          : task,
      ),
    )

    void playAlarm(alarm)

    if (isTaskComplete) {
      setIsRunning(false)
      setTimeLeft(0)
      return
    }

    setTimeLeft(
      getStepDurationSeconds(
        { ...activeTask, completedSteps: nextCompletedSteps, completed: false },
        intervals,
      ),
    )
  }

  useEffect(() => {
    if (!isRunning || !activeTask || activeTask.completed || timeLeft <= 0) {
      return
    }

    const timer = window.setTimeout(() => {
      setTimeLeft((prev) => {
        if (prev > 1) {
          return prev - 1
        }

        const nextCompletedSteps = Math.min(
          activeTask.blockIndexes.length,
          activeTask.completedSteps + 1,
        )
        const isTaskComplete = nextCompletedSteps >= activeTask.blockIndexes.length

        setTasks((prevTasks) =>
          prevTasks.map((task) =>
            task.id === activeTask.id
              ? {
                  ...task,
                  completedSteps: nextCompletedSteps,
                  completed: isTaskComplete,
                }
              : task,
          ),
        )

        void playAlarm(alarm)

        if (isTaskComplete) {
          setIsRunning(false)
          return 0
        }

        return getStepDurationSeconds(
          { ...activeTask, completedSteps: nextCompletedSteps, completed: false },
          intervals,
        )
      })
    }, 1000)

    return () => {
      window.clearTimeout(timer)
    }
  }, [activeTask, alarm, intervals, isRunning, playAlarm, timeLeft])

  const toggleRunning = useCallback(async () => {
    if (!activeTask || activeTask.completed) {
      return
    }

    if (!isRunning) {
      await ensureAudioContext()

      if (timeLeft <= 0) {
        setTimeLeft(getStepDurationSeconds(activeTask, intervals))
      }
    }

    setIsRunning((prev) => !prev)
  }, [activeTask, ensureAudioContext, intervals, isRunning, timeLeft])

  const selectTask = (taskId: string) => {
    const nextActiveTask = tasks.find((task) => task.id === taskId)
    if (!nextActiveTask) {
      return
    }

    setIsRunning(false)
    setActiveTaskId(taskId)
    setTimeLeft(getStepDurationSeconds(nextActiveTask, intervals))
  }

  const resetActiveTask = () => {
    if (!activeTask) {
      return
    }

    const nextTasks = tasks.map((task) =>
      task.id === activeTask.id
        ? {
            ...task,
            completed: false,
            completedSteps: 0,
          }
        : task,
    )

    const updatedTask = nextTasks.find((task) => task.id === activeTask.id)

    setTasks(nextTasks)
    setIsRunning(false)
    if (updatedTask) {
      setTimeLeft(getStepDurationSeconds(updatedTask, intervals))
    }
  }

  const resetAfterIntervalChange = (nextIntervals: IntervalBlock[]) => {
    const nextTasks = normalizeTasksForIntervals(tasks, nextIntervals.length)
    const nextActiveTaskId = chooseActiveTaskId(activeTaskId, nextTasks)
    const nextActiveTask = nextActiveTaskId
      ? nextTasks.find((task) => task.id === nextActiveTaskId) ?? null
      : null

    setIntervals(nextIntervals)
    setTasks(nextTasks)
    setIsRunning(false)
    setActiveTaskId(nextActiveTaskId)
    setTimeLeft(
      nextActiveTask
        ? getStepDurationSeconds(nextActiveTask, nextIntervals)
        : nextIntervals[0].minutes * 60,
    )
  }

  const updateInterval = (index: number, patch: Partial<IntervalBlock>) => {
    const nextIntervals = intervals.map((interval, intervalIndex) =>
      intervalIndex === index ? { ...interval, ...patch } : interval,
    )

    resetAfterIntervalChange(nextIntervals)
  }

  const addInterval = () => {
    const nextIntervals = [
      ...intervals,
      { id: createId('block'), type: 'work' as const, minutes: 25 },
    ]

    resetAfterIntervalChange(nextIntervals)
  }

  const removeInterval = (indexToRemove: number) => {
    if (intervals.length <= 1) {
      return
    }

    const nextIntervals = intervals.filter((_, index) => index !== indexToRemove)
    resetAfterIntervalChange(nextIntervals)
  }

  const addTask = () => {
    const cleanedTitle = newTaskTitle.trim()
    if (!cleanedTitle) {
      return
    }

    const nextTask: Task = {
      id: createId('task'),
      title: cleanedTitle,
      blockIndexes: getAllIntervalIndexes(intervals.length),
      completedSteps: 0,
      completed: false,
    }

    const nextTasks = [...tasks, nextTask]
    setTasks(nextTasks)
    setNewTaskTitle('')
    setIsRunning(false)
    setActiveTaskId(nextTask.id)
    setTimeLeft(getStepDurationSeconds(nextTask, intervals))
  }

  const removeTask = (taskId: string) => {
    const nextTasks = tasks.filter((task) => task.id !== taskId)
    const nextActiveTaskId =
      taskId === activeTaskId
        ? chooseActiveTaskId(null, nextTasks)
        : chooseActiveTaskId(activeTaskId, nextTasks)

    const nextActiveTask = nextActiveTaskId
      ? nextTasks.find((task) => task.id === nextActiveTaskId) ?? null
      : null

    setTasks(nextTasks)
    setIsRunning(false)
    setActiveTaskId(nextActiveTaskId)
    setTimeLeft(
      nextActiveTask
        ? getStepDurationSeconds(nextActiveTask, intervals)
        : intervals[0].minutes * 60,
    )
  }

  return (
    <main className="pomodoro-app">
      <section className="panel task-panel">
        <h2>Tasks</h2>
        <p className="panel-note">
          Every task uses the full interval sequence below. Pick an active task and
          run it step-by-step.
        </p>

        <div className="task-form">
          <input
            type="text"
            value={newTaskTitle}
            onChange={(event) => setNewTaskTitle(event.target.value)}
            placeholder="Task name"
          />

          <button type="button" onClick={addTask}>
            Add Task
          </button>
        </div>

        <ul className="task-list">
          {tasks.length === 0 && (
            <li className="empty">No tasks yet. Add one and assign intervals.</li>
          )}
          {tasks.map((task) => {
            const taskCurrentStep = getCurrentStepIndex(task)

            return (
              <li
                key={task.id}
                className={`task-card ${task.id === activeTaskId ? 'active' : ''} ${task.completed ? 'done' : ''}`}
              >
                <div className="task-head">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => selectTask(task.id)}
                  >
                    {task.id === activeTaskId ? 'Active' : 'Set Active'}
                  </button>
                  <strong>{task.title}</strong>
                  <span className="task-metric">
                    {task.completedSteps}/{task.blockIndexes.length} steps
                  </span>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => removeTask(task.id)}
                  >
                    Delete
                  </button>
                </div>

                <div className="task-steps">
                  {task.blockIndexes.map((blockIndex, stepIndex) => {
                    const block = intervals[blockIndex]
                    const status =
                      stepIndex < task.completedSteps
                        ? 'done'
                        : task.id === activeTaskId &&
                            stepIndex === taskCurrentStep &&
                            !task.completed
                          ? 'current'
                          : 'pending'

                    return (
                      <span key={`${task.id}-${blockIndex}-${stepIndex}`} className={`step-chip ${status}`}>
                        Step {stepIndex + 1}: {block?.type === 'work' ? 'Work' : 'Break'} {block?.minutes ?? '?'}m
                      </span>
                    )
                  })}
                </div>
              </li>
            )
          })}
        </ul>

        <p className="task-progress">
          Completed tasks: {completedTasks}/{tasks.length}
        </p>
      </section>

      <section className="timer-card">
        <p className="label">Active Task</p>
        <h1>{activeTask?.title ?? 'Select a Task'}</h1>
        <p className="step-status">
          {activeTask
            ? activeTask.completed
              ? `Completed ${activeTask.blockIndexes.length}/${activeTask.blockIndexes.length} steps`
              : `Step ${activeStepIndex + 1} of ${activeTask.blockIndexes.length}: ${activeBlock.type === 'work' ? 'Work' : 'Break'} ${activeBlock.minutes}m`
            : 'Create or select a task to start the timer'}
        </p>
        <p className="clock" aria-live="polite">
          {formatClock(timeLeft)}
        </p>

        <div className="button-row">
          <button
            type="button"
            onClick={() => {
              void toggleRunning()
            }}
            disabled={!activeTask || activeTask.completed}
          >
            {isRunning ? 'Pause' : 'Start'}
          </button>
          <button
            type="button"
            className="ghost"
            onClick={resetActiveTask}
            disabled={!activeTask}
          >
            Reset Task
          </button>
          <button
            type="button"
            className="ghost"
            onClick={completeCurrentStep}
            disabled={!activeTask || activeTask.completed}
          >
            Complete Step
          </button>
        </div>

        <div className="alarm-row">
          <label htmlFor="alarm-choice">Alarm</label>
          <select
            id="alarm-choice"
            value={alarm}
            onChange={(event) => setAlarm(event.target.value as AlarmOption)}
          >
            {(Object.keys(ALARM_LABELS) as AlarmOption[]).map((alarmKey) => (
              <option key={alarmKey} value={alarmKey}>
                {ALARM_LABELS[alarmKey]}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              void playAlarm(alarm)
            }}
          >
            Preview
          </button>
        </div>
      </section>

      <section className="panel interval-panel">
        <h2>Intervals</h2>
        <p className="panel-note">
          Default plan: 25 work, 5 break, 20 work, 10 break.
        </p>
        <div className="interval-list">
          {intervals.map((interval, index) => (
            <div
              className={`interval-item ${index === activeBlockIndex ? 'active' : ''}`}
              key={interval.id}
            >
              <span className="index">{index + 1}</span>
              <select
                value={interval.type}
                onChange={(event) =>
                  updateInterval(index, {
                    type: event.target.value as IntervalType,
                  })
                }
                aria-label={`Block ${index + 1} type`}
              >
                <option value="work">Work</option>
                <option value="break">Break</option>
              </select>
              <input
                type="number"
                min={1}
                max={180}
                value={interval.minutes}
                onChange={(event) =>
                  updateInterval(index, {
                    minutes: Math.min(180, Math.max(1, Number(event.target.value) || 1)),
                  })
                }
                aria-label={`Block ${index + 1} minutes`}
              />
              <span className="minutes-label">min</span>
              <button
                type="button"
                className="text-btn"
                onClick={() => removeInterval(index)}
                disabled={intervals.length === 1}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
        <button type="button" className="ghost" onClick={addInterval}>
          Add Interval
        </button>
      </section>
    </main>
  )
}

export default App
