import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckResult } from '@/checker';
import type { Task } from '@/content/loadCourse';

const mock = vi.hoisted(() => {
  const writes = vi.fn();
  const check = vi.fn();
  const engine = { init: vi.fn(async () => {}), introspect: vi.fn(async () => ({ tables: [] })), execute: vi.fn() };
  return { writes, check, engine };
});
vi.mock('@/platform', () => ({ writeStore: mock.writes }));
vi.mock('@/engine', () => ({ createEngine: () => mock.engine }));
vi.mock('@/checker', async (load) => ({
  ...((await load()) as object),
  createChecker: () => ({ check: mock.check }),
}));

import { emptyProgress } from '@/progress/model';
import { selectTask, useProgress } from '@/progress/store';
import { useWorkspace } from './workspace';

const task = { id: 'draft-a', type: 'sql', courseId: 'postgres', solution: 'SELECT 1', starter: '' } as unknown as Task;
const next = { ...task, id: 'draft-b' } as Task;
const progress = (t: Task = task) => selectTask(t)(useProgress.getState());

beforeEach(() => {
  useProgress.setState({ doc: emptyProgress() });
  useWorkspace.setState({ task, code: '', verdict: null });
  mock.writes.mockClear();
  mock.check.mockReset();
  mock.engine.execute.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('SQL drafts', () => {
  it('saves a typed draft while the user stays on the lesson', async () => {
    vi.useFakeTimers();
    useWorkspace.getState().setCode('SELECT 42');
    await vi.advanceTimersByTimeAsync(450);
    expect(mock.writes).toHaveBeenLastCalledWith('progress', expect.objectContaining({
      courses: { postgres: expect.objectContaining({ tasks: { 'draft-a': expect.objectContaining({ draft: 'SELECT 42' }) } }) },
    }));
  });

  it('does not overwrite a newer edit with the code an earlier check ran', async () => {
    let finish!: (r: CheckResult) => void;
    mock.check.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    useWorkspace.getState().setCode('SELECT 1');
    const active = useWorkspace.getState().check();
    await vi.waitFor(() => expect(mock.check).toHaveBeenCalled());
    useWorkspace.getState().setCode('SELECT 2');
    finish({ passed: false, problems: [] });
    await active;
    expect(progress().draft).toBe('SELECT 2');
  });

  it('does not paste a verdict or diagnostics into the next lesson', async () => {
    let finish!: (r: CheckResult) => void;
    mock.check.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const active = useWorkspace.getState().check();
    await vi.waitFor(() => expect(mock.check).toHaveBeenCalled());
    useWorkspace.getState().closeTask();
    useWorkspace.setState({ task: next });
    finish({ passed: false, problems: ['old task only'] });
    await active;
    expect(useWorkspace.getState().verdict).toBeNull();
    expect(useWorkspace.getState().log.some((entry) => entry.text === 'old task only')).toBe(false);
    expect(progress(next).attempts).toBe(0);
  });

  it('does not show the result of an earlier Run in the next lesson', async () => {
    let finish!: (r: unknown) => void;
    mock.engine.execute.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    useWorkspace.getState().setCode('SELECT 1');
    const running = useWorkspace.getState().run();
    await vi.waitFor(() => expect(mock.engine.execute).toHaveBeenCalledWith('SELECT 1'));
    useWorkspace.getState().closeTask();
    useWorkspace.setState({ task: next });
    finish({ results: [{ columns: ['n'], rows: [{ n: 1 }], rowCount: 1 }], notices: [], durationMs: 1 });
    await running;
    expect(useWorkspace.getState().result).toBeNull();
  });
});
