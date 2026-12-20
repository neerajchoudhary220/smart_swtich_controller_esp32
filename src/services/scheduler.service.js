import { generateRequestId } from '../utils/crypto.js';
import { nowUtcIso, calculateNextRunAt } from '../utils/time.js';
import { NotFoundError, ConflictError, BadRequestError } from '../utils/errors.js';

export function createSchedulerService({
  config,
  timerRepository,
  scheduleRepository,
  deviceService,
  activityService,
  logger,
  broadcast = () => {}
}) {
  let intervalId = null;
  let ticking = false;

  /**
   * Handle overdue/interrupted tasks on server startup WITHOUT activating hardware.
   */
  function recoverOnStartup() {
    const now = new Date();
    const nowIso = now.toISOString();

    // 1. Interrupted executing timers
    const executingTimers = timerRepository.findExecuting();
    for (const timer of executingTimers) {
      const updated = timerRepository.markFailed(timer.id, 'Interrupted by server restart', nowIso);
      activityService.record({
        deviceId: timer.device_id,
        eventType: 'command_failed',
        message: `Timer "${timer.name}" failed: interrupted by server restart`,
        source: 'Timer',
        requestId: timer.request_id,
        metadata: { timer_id: timer.id }
      });
      broadcast('timer_updated', { timer: updated });
    }

    // 2. Overdue pending timers (missed while server was down)
    const overdueTimers = timerRepository.findOverduePending(nowIso);
    for (const timer of overdueTimers) {
      const updated = timerRepository.markFailed(timer.id, 'Missed while server was offline', nowIso);
      activityService.record({
        deviceId: timer.device_id,
        eventType: 'command_failed',
        message: `Timer "${timer.name}" missed while server was offline (not executed)`,
        source: 'Timer',
        metadata: { timer_id: timer.id, execute_at: timer.execute_at }
      });
      broadcast('timer_updated', { timer: updated });
    }

    // 3. Interrupted executing schedule records
    const executingScheduleRows = scheduleRepository.findExecutingRows();
    for (const row of executingScheduleRows) {
      scheduleRepository.updateExecution(row.id, 'failed', nowIso, 'Interrupted by server restart');
    }

    // 4. Overdue enabled schedules -> record missed execution, advance next_run_at
    const overdueSchedules = scheduleRepository.findOverdue(nowIso);
    for (const schedule of overdueSchedules) {
      const nextRunAt =
        schedule.type === 'once' ? null : calculateNextRunAt(schedule, now);
      const keepEnabled = schedule.type !== 'once' && Boolean(nextRunAt);

      const recorded = scheduleRepository.markMissedExecution(
        schedule,
        nextRunAt,
        keepEnabled,
        'Missed while server was offline',
        nowIso
      );

      if (recorded) {
        activityService.record({
          deviceId: schedule.device_id,
          eventType: 'command_failed',
          message: `Schedule "${schedule.name}" missed while server was offline (not executed)`,
          source: 'Schedule',
          metadata: { schedule_id: schedule.id, scheduled_for: schedule.next_run_at }
        });
      }

      const fresh = scheduleRepository.findById(schedule.id);
      if (fresh) {
        broadcast('schedule_updated', { schedule: fresh });
      }
    }

    logger.debug('Scheduler startup recovery complete');
  }

  async function executeTimer(timer) {
    const nowIso = nowUtcIso();
    const requestId = generateRequestId();
    const claimed = timerRepository.claimForExecution(timer.id, requestId, nowIso);
    if (!claimed) {
      return;
    }

    const executingTimer = timerRepository.findById(timer.id);
    broadcast('timer_updated', { timer: executingTimer });

    if (!deviceService.isDeviceOnline(timer.device_id)) {
      const failed = timerRepository.markFailed(timer.id, 'Device was offline when timer fired', nowUtcIso());
      activityService.record({
        deviceId: timer.device_id,
        eventType: 'command_failed',
        message: `Timer "${timer.name}" failed: device offline`,
        source: 'Timer',
        requestId,
        metadata: { timer_id: timer.id, action: timer.action }
      });
      broadcast('timer_updated', { timer: failed });
      return;
    }

    try {
      await deviceService.requestSwitchState(timer.device_id, timer.action, {
        source: 'Timer',
        requestId
      });
      const executedAt = nowUtcIso();
      const updated = timerRepository.markExecuted(timer.id, executedAt, executedAt);
      activityService.record({
        deviceId: timer.device_id,
        eventType: 'timer_executed',
        message: `Timer "${timer.name}" executed (switch ${timer.action === 1 ? 'ON' : 'OFF'})`,
        source: 'Timer',
        requestId,
        metadata: { timer_id: timer.id, action: timer.action }
      });
      broadcast('timer_updated', { timer: updated });
    } catch (err) {
      const failed = timerRepository.markFailed(timer.id, err.message, nowUtcIso());
      activityService.record({
        deviceId: timer.device_id,
        eventType: 'command_failed',
        message: `Timer "${timer.name}" failed: ${err.message}`,
        source: 'Timer',
        requestId,
        metadata: { timer_id: timer.id, action: timer.action }
      });
      broadcast('timer_updated', { timer: failed });
    }
  }

  async function executeSchedule(schedule) {
    const now = new Date();
    const nowIso = now.toISOString();
    const requestId = generateRequestId();
    const scheduledFor = schedule.next_run_at;

    // Strictly calculate next run AFTER the scheduled slot (not just now)
    const refAfter = new Date(Math.max(now.getTime(), new Date(scheduledFor).getTime() + 1000));
    const nextRunAt =
      schedule.type === 'once' ? null : calculateNextRunAt(schedule, refAfter);
    const keepEnabled = schedule.type !== 'once' && Boolean(nextRunAt);

    const executionId = scheduleRepository.claimDueExecution(
      schedule,
      requestId,
      nextRunAt,
      keepEnabled,
      nowIso
    );

    if (!executionId) {
      return;
    }

    broadcast('schedule_updated', { schedule: scheduleRepository.findById(schedule.id) });

    if (!deviceService.isDeviceOnline(schedule.device_id)) {
      const failedAt = nowUtcIso();
      scheduleRepository.updateExecution(executionId, 'failed', failedAt, 'Device was offline when schedule fired');
      activityService.record({
        deviceId: schedule.device_id,
        eventType: 'command_failed',
        message: `Schedule "${schedule.name}" failed: device offline`,
        source: 'Schedule',
        requestId,
        metadata: { schedule_id: schedule.id, scheduled_for: scheduledFor, action: schedule.action }
      });
      broadcast('schedule_updated', { schedule: scheduleRepository.findById(schedule.id) });
      return;
    }

    try {
      await deviceService.requestSwitchState(schedule.device_id, schedule.action, {
        source: 'Schedule',
        requestId
      });
      const executedAt = nowUtcIso();
      scheduleRepository.updateExecution(executionId, 'executed', executedAt, null);
      activityService.record({
        deviceId: schedule.device_id,
        eventType: 'schedule_executed',
        message: `Schedule "${schedule.name}" executed (switch ${schedule.action === 1 ? 'ON' : 'OFF'})`,
        source: 'Schedule',
        requestId,
        metadata: { schedule_id: schedule.id, scheduled_for: scheduledFor, action: schedule.action }
      });
      broadcast('schedule_updated', { schedule: scheduleRepository.findById(schedule.id) });
    } catch (err) {
      const failedAt = nowUtcIso();
      scheduleRepository.updateExecution(executionId, 'failed', failedAt, err.message);
      activityService.record({
        deviceId: schedule.device_id,
        eventType: 'command_failed',
        message: `Schedule "${schedule.name}" failed: ${err.message}`,
        source: 'Schedule',
        requestId,
        metadata: { schedule_id: schedule.id, scheduled_for: scheduledFor, action: schedule.action }
      });
      broadcast('schedule_updated', { schedule: scheduleRepository.findById(schedule.id) });
    }
  }

  async function tick() {
    if (ticking) {
      return;
    }
    ticking = true;
    try {
      const nowIso = nowUtcIso();
      const dueTimers = timerRepository.findDue(nowIso);
      const dueSchedules = scheduleRepository.findDue(nowIso);

      for (const timer of dueTimers) {
        // Run sequentially so concurrent commands don't collide on the single GPIO21 pending slot
        await executeTimer(timer);
      }

      for (const schedule of dueSchedules) {
        await executeSchedule(schedule);
      }
    } catch (err) {
      logger.error('Scheduler tick error', { error: err.message });
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (intervalId) {
      return;
    }
    recoverOnStartup();
    intervalId = setInterval(() => {
      tick();
    }, config.schedulerIntervalMs);
    intervalId.unref?.();
    logger.debug('Scheduler service started', { intervalMs: config.schedulerIntervalMs });
  }

  function stop() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  // ---- CRUD helpers for Timers ----
  function listTimers() {
    return timerRepository.findAll();
  }

  function createTimer(input) {
    const deviceId = input.device_id || config.device.id;
    // Verify device exists
    deviceService.getDevice(deviceId);

    const totalSeconds = input.hours * 3600 + input.minutes * 60 + input.seconds;
    const now = new Date();
    const executeAt = new Date(now.getTime() + totalSeconds * 1000).toISOString();

    const timer = timerRepository.create({
      deviceId,
      name: input.name,
      action: input.action,
      executeAt,
      nowIso: now.toISOString()
    });

    activityService.record({
      deviceId,
      eventType: 'timer_created',
      message: `Timer "${timer.name}" set to turn ${timer.action === 1 ? 'ON' : 'OFF'} in ${formatDurationShort(totalSeconds)}`,
      source: 'Timer',
      metadata: { timer_id: timer.id, execute_at: timer.execute_at, action: timer.action }
    });

    broadcast('timer_created', { timer });
    return timer;
  }

  function cancelTimer(id) {
    const existing = timerRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('Timer not found', 'TIMER_NOT_FOUND');
    }
    if (existing.status !== 'pending') {
      throw new ConflictError(`Cannot cancel timer with status "${existing.status}"`, 'TIMER_NOT_PENDING');
    }

    const updated = timerRepository.cancelPending(id, nowUtcIso());
    if (!updated) {
      throw new ConflictError('Timer is no longer pending', 'TIMER_NOT_PENDING');
    }

    activityService.record({
      deviceId: updated.device_id,
      eventType: 'timer_cancelled',
      message: `Timer "${updated.name}" cancelled`,
      source: 'Timer',
      metadata: { timer_id: updated.id }
    });

    broadcast('timer_updated', { timer: updated });
    return updated;
  }

  // ---- CRUD helpers for Schedules ----
  function listSchedules() {
    return scheduleRepository.findAll();
  }

  function normalizeTime(timeStr) {
    const parts = timeStr.split(':');
    const hh = parts[0].padStart(2, '0');
    const mm = parts[1].padStart(2, '0');
    const ss = (parts[2] || '00').padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function createSchedule(input) {
    const deviceId = input.device_id || config.device.id;
    deviceService.getDevice(deviceId);

    const timezone = input.timezone || config.timezone;
    const scheduledTime = normalizeTime(input.scheduled_time);
    const weekdays =
      input.type === 'weekdays'
        ? [...new Set(input.weekdays)].sort((a, b) => a - b)
        : null;
    const scheduledDate = input.type === 'once' ? input.scheduled_date : null;

    const candidate = {
      type: input.type,
      timezone,
      scheduled_date: scheduledDate,
      scheduled_time: scheduledTime,
      weekdays
    };

    const nextRunAt = calculateNextRunAt(candidate, new Date());
    if (input.type === 'once' && !nextRunAt) {
      throw new BadRequestError('One-time schedule must be in the future', 'SCHEDULE_IN_PAST');
    }

    const schedule = scheduleRepository.create({
      deviceId,
      name: input.name,
      type: input.type,
      action: input.action,
      timezone,
      scheduledDate,
      scheduledTime,
      weekdays,
      nextRunAt: input.enabled ? nextRunAt : null,
      enabled: input.enabled,
      nowIso: nowUtcIso()
    });

    activityService.record({
      deviceId,
      eventType: 'schedule_created',
      message: `Schedule "${schedule.name}" created (${schedule.type}, switch ${schedule.action === 1 ? 'ON' : 'OFF'} at ${scheduledTime.slice(0, 5)})`,
      source: 'Schedule',
      metadata: { schedule_id: schedule.id, type: schedule.type, next_run_at: schedule.next_run_at }
    });

    broadcast('schedule_updated', { schedule });
    return schedule;
  }

  function updateSchedule(id, input) {
    const existing = scheduleRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('Schedule not found', 'SCHEDULE_NOT_FOUND');
    }

    const timezone = input.timezone || existing.timezone || config.timezone;
    const scheduledTime = normalizeTime(input.scheduled_time);
    const weekdays =
      input.type === 'weekdays'
        ? [...new Set(input.weekdays)].sort((a, b) => a - b)
        : null;
    const scheduledDate = input.type === 'once' ? input.scheduled_date : null;

    const candidate = {
      type: input.type,
      timezone,
      scheduled_date: scheduledDate,
      scheduled_time: scheduledTime,
      weekdays
    };

    const nextRunAt = calculateNextRunAt(candidate, new Date());
    if (input.enabled && input.type === 'once' && !nextRunAt) {
      throw new BadRequestError('One-time schedule must be in the future', 'SCHEDULE_IN_PAST');
    }

    const updated = scheduleRepository.update(
      id,
      {
        name: input.name,
        type: input.type,
        action: input.action,
        timezone,
        scheduledDate,
        scheduledTime,
        weekdays,
        nextRunAt: input.enabled ? nextRunAt : null,
        enabled: input.enabled
      },
      nowUtcIso()
    );

    broadcast('schedule_updated', { schedule: updated });
    return updated;
  }

  function toggleSchedule(id, desiredEnabled) {
    const existing = scheduleRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('Schedule not found', 'SCHEDULE_NOT_FOUND');
    }

    const nextEnabled = desiredEnabled === undefined ? !existing.enabled : Boolean(desiredEnabled);
    let nextRunAt = null;
    if (nextEnabled) {
      nextRunAt = calculateNextRunAt(existing, new Date());
      if (existing.type === 'once' && !nextRunAt) {
        throw new BadRequestError(
          'Cannot enable a one-time schedule whose date/time has already passed',
          'SCHEDULE_IN_PAST'
        );
      }
    }

    const updated = scheduleRepository.toggle(id, nextEnabled, nextRunAt, nowUtcIso());
    broadcast('schedule_updated', { schedule: updated });
    return updated;
  }

  function deleteSchedule(id) {
    const existing = scheduleRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('Schedule not found', 'SCHEDULE_NOT_FOUND');
    }
    scheduleRepository.delete(id);
    broadcast('schedule_updated', { deleted_id: id });
    return existing;
  }

  return {
    start,
    stop,
    tick,
    recoverOnStartup,
    listTimers,
    createTimer,
    cancelTimer,
    listSchedules,
    createSchedule,
    updateSchedule,
    toggleSchedule,
    deleteSchedule
  };
}

function formatDurationShort(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const parts = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  if (s > 0 || parts.length === 0) parts.push(`${s}s`);
  return parts.join(' ');
}

