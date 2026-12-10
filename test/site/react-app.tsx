// A React uploader that re-renders constantly while the chooser is open, and can
// replace its input element (as a keyed re-mount does).
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

declare global { interface Window { __react: { changes: Array<{ names: string[]; inputId: number }>; renders: number } } }
window.__react = { changes: [], renders: 0 };
let nextInputId = 1;
const inputIds = new WeakMap<HTMLInputElement, number>();

function Uploader() {
  const [files, setFiles] = useState<File[]>([]);
  const [tick, setTick] = useState(0);
  const [generation, setGeneration] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  window.__react.renders++;
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 150);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    (window as unknown as { __remount: () => void }).__remount = () => setGeneration((g) => g + 1);
  }, []);
  const idOf = (el: HTMLInputElement) => {
    if (!inputIds.has(el)) inputIds.set(el, nextInputId++);
    return inputIds.get(el)!;
  };
  return (
    <div>
      <h1>React uploader</h1>
      <button id="react-btn" type="button" onClick={() => inputRef.current?.click()}>Add photo</button>
      <input
        key={generation}
        ref={inputRef}
        id="react-input"
        data-generation={generation}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          window.__react.changes.push({ names: list.map((f) => f.name), inputId: idOf(e.target) });
          setFiles(list);
        }}
      />
      <p id="react-tick">Renders: {tick}</p>
      <ul id="react-files">{files.map((f) => <li key={f.name}>{f.name}</li>)}</ul>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Uploader />);
