import type { ProtocolClient } from '../coverage/collect';

/** `chrome.debugger` as a protocol client, attached for the length of one task. */
export async function withDebugger<T>(
  tabId: number, task: (client: ProtocolClient) => Promise<T>,
): Promise<T> {
  const target = { tabId };
  const listeners = new Map<string, (params: unknown) => void>();
  const onEvent = (
    source: chrome.debugger.Debuggee, method: string, params?: object,
  ): void => {
    if (source.tabId === tabId) listeners.get(method)?.(params);
  };

  await chrome.debugger.attach(target, '1.3');
  chrome.debugger.onEvent.addListener(onEvent);
  try {
    return await task({
      send: (method, params) => chrome.debugger.sendCommand(target, method, params ?? {}),
      on: (method, listener) => { listeners.set(method, listener); },
    });
  } finally {
    chrome.debugger.onEvent.removeListener(onEvent);
    try {
      await chrome.debugger.detach(target);
    } catch {
      /* the tab closed and took the session with it */
    }
  }
}
