const SYNC_ALARM = 'sync';

const DAILY_SNAPSHOT_ALARM = 'daily-snapshot';

const PERIOD_IN_MINUTES = { [SYNC_ALARM]: 1, [DAILY_SNAPSHOT_ALARM]: 24 * 60 };

export interface AlarmHandlers {
  onSync: () => Promise<void>;
  onDailySnapshot: () => Promise<void>;
}

/** Registers the alarms and their handlers. Call it while the worker starts. */
export function startAlarms({ onSync, onDailySnapshot }: AlarmHandlers) {
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === SYNC_ALARM) {
      void onSync();
    }

    if (name === DAILY_SNAPSHOT_ALARM) {
      void onDailySnapshot();
    }
  });

  for (const [alarmName, periodInMinutes] of Object.entries(PERIOD_IN_MINUTES)) {
    void createMissingAlarm(alarmName, periodInMinutes);
  }
}

/** Creating it again would restart its period, and the daily one would never go off. */
async function createMissingAlarm(alarmName: string, periodInMinutes: number) {
  if (!(await chrome.alarms.get(alarmName))) {
    await chrome.alarms.create(alarmName, { periodInMinutes });
  }
}
