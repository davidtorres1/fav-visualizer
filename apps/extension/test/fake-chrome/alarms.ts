import { createFakeEvent } from './fake-event.ts';

export interface FakeAlarm {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
}

export interface AlarmCreateInfo {
  when?: number;
  delayInMinutes?: number;
  periodInMinutes?: number;
}

/** An in-memory `chrome.alarms`. Nothing fires by itself: tests call `fireAlarm`. */
export function createFakeAlarms() {
  const alarmsByName = new Map<string, FakeAlarm>();

  const onAlarm = createFakeEvent<[alarm: FakeAlarm]>();

  // `async` because Chrome's are.
  /* eslint-disable @typescript-eslint/require-await */
  const alarmsApi = {
    onAlarm,

    /** Replaces an alarm with the same name. */
    async create(name: string, { when, delayInMinutes, periodInMinutes }: AlarmCreateInfo): Promise<void> {
      if (when === undefined && delayInMinutes === undefined && periodInMinutes === undefined) {
        throw new Error('Must set at least one of when, delayInMinutes, or periodInMinutes.');
      }

      if (when !== undefined && delayInMinutes !== undefined) {
        throw new Error('Cannot set both when and delayInMinutes.');
      }

      alarmsByName.set(name, {
        name,
        scheduledTime: when ?? Date.now() + (delayInMinutes ?? periodInMinutes ?? 0) * 60_000,
        ...(periodInMinutes === undefined ? {} : { periodInMinutes }),
      });
    },

    async get(name: string): Promise<FakeAlarm | undefined> {
      return structuredClone(alarmsByName.get(name));
    },

    async getAll(): Promise<FakeAlarm[]> {
      return structuredClone([...alarmsByName.values()]);
    },

    async clear(name: string): Promise<boolean> {
      return alarmsByName.delete(name);
    },
  };
  /* eslint-enable @typescript-eslint/require-await */

  return {
    alarmsApi,

    /** Makes a scheduled alarm go off now. One without a period is then gone. */
    fireAlarm: (name: string) => {
      const alarm = alarmsByName.get(name);

      if (!alarm) {
        throw new Error(`No alarm is called "${name}".`);
      }

      if (alarm.periodInMinutes === undefined) {
        alarmsByName.delete(name);
      } else {
        alarmsByName.set(name, { ...alarm, scheduledTime: Date.now() + alarm.periodInMinutes * 60_000 });
      }

      onAlarm.emit(alarm);
    },

    removeAllListeners: onAlarm.removeAllListeners,
  };
}
