import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from './components/Editor.tsx';
import { Home } from './components/Home.tsx';
import './styles.css';

/** Hash routes work on any static host without rewrite rules. */
const route = () => /^#\/d\/([\w-]+)$/.exec(location.hash)?.[1] ?? null;

function App() {
  const [id, setId] = useState(route);
  useEffect(() => {
    const on = () => setId(route());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  const open = (to: string) => { location.hash = `/d/${to}`; };
  return id ? <Editor key={id} id={id} onOpen={open} onHome={() => { location.hash = '/'; }} /> : <Home onOpen={open} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
