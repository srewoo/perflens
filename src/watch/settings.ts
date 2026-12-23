const KEY = 'perflens:watch';

/** Off until the user asks: watching saves a reading for every visit to an allowed site. */
export async function watchEnabled(): Promise<boolean> {
  return (await chrome.storage.local.get(KEY))[KEY] === true;
}

export async function setWatch(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [KEY]: on });
}
