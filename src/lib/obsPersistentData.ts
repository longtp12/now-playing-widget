import type OBSWebSocket from 'obs-websocket-js';
import type { OBSRequestTypes } from 'obs-websocket-js';

type Realm = OBSRequestTypes['SetPersistentData']['realm'];

/**
 * Every persistent-data write from this page, one at a time.
 *
 * obs-websocket keeps all slots of a realm in one JSON file and handles requests on a thread
 * pool: each write reads the whole file, changes one slot and rewrites the file. Two writes
 * at once can read the file half-written, take it for empty, and save only their own slot,
 * wiping the others (the show and the subtitles vanished while the playlist player rewrote
 * its state every few seconds). Waiting for each write to finish before sending the next
 * keeps this page's writes from overlapping.
 */
let queue: Promise<unknown> = Promise.resolve();

export function setPersistentData(obs: OBSWebSocket, realm: Realm, slotName: string, slotValue: unknown): Promise<void> {
  const write = queue.then(async () => {
    await obs.call('SetPersistentData', {
      realm,
      slotName,
      slotValue: slotValue as OBSRequestTypes['SetPersistentData']['slotValue'],
    });
  });
  // A failed write must not stop the ones after it.
  queue = write.catch(() => {});
  return write;
}
