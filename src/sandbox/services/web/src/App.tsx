import { useEffect, useState, type FormEvent } from 'react';
import { addItem, listItems, type Item } from './api';

export function App() {
  const [items, setItems] = useState<Item[]>();
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    listItems().then(setItems, (reason: Error) => setError(reason.message));
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const item = await addItem(name);
      setItems((current = []) => [...current, item]);
      setName('');
      setError('');
    } catch (reason) {
      setError((reason as Error).message);
    }
  }

  return (
    <main>
      <h1>Items</h1>
      <form onSubmit={submit}>
        <label htmlFor="name">Name</label>
        <input id="name" value={name} onChange={(event) => setName(event.target.value)} required />
        <button>Add</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!items && !error && <p>Loading…</p>}
      <ul>
        {items?.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
    </main>
  );
}
