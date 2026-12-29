declare global {
  interface Window {
    /** Set by /config.js at run time, so one build works in every environment. */
    APP_CONFIG: { apiUrl: string };
  }
}

export interface Item {
  id: number;
  name: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${window.APP_CONFIG.apiUrl}${path}`, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

export const listItems = () => request<Item[]>('/items');

export const addItem = (name: string) =>
  request<Item>('/items', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
