import { ipcMain } from 'electron';
import { getDb } from '../db/database';
import { changeFocusSession, dailyFocus } from '../db/focusTotals';

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function registerPomodoroIpc(): void {
  ipcMain.handle(
    'pomodoro:recordSession',
    (
      _e,
      payload: {
        todo_id: number | null;
        topic: string;
        mode: string;
        duration_seconds: number;
        started_at: string;
        ended_at: string;
        completed: boolean;
      }
    ) => {
      const db = getDb();
      const parsedEnd = payload.ended_at ? new Date(payload.ended_at) : new Date();
      const validEnd = Number.isNaN(parsedEnd.getTime()) ? new Date() : parsedEnd;
      const date = formatDate(validEnd);
      const safeEndedAt = validEnd.toISOString();
      const safeDuration = Number.isFinite(Number(payload.duration_seconds))
        ? Math.max(0, Math.round(Number(payload.duration_seconds)))
        : 0;
      if (!safeDuration) throw new Error('计时尚未开始');

      // Verify bound todo still exists before linking
      let validTodoId: number | null = null;
      if (payload.todo_id !== null && payload.todo_id !== undefined) {
        const exists = db.get<{ id: number }>('SELECT id FROM todos WHERE id = ?', [payload.todo_id]);
        if (exists) validTodoId = exists.id;
      }

      const res = db.transaction(() => {
        const mode = payload.mode || 'focus';
        const insert = () => db.run(
          `INSERT INTO pomodoro_sessions
           (todo_id, topic, mode, duration_seconds, started_at, ended_at, date, completed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            validTodoId,
            payload.topic || '自由专注',
            mode,
            safeDuration,
            payload.started_at,
            safeEndedAt,
            date,
            payload.completed ? 1 : 0,
          ],
          true
        );
        return mode === 'focus' || mode === 'stopwatch'
          ? changeFocusSession(db, date, validTodoId, insert)
          : insert();
      });

      return db.get(
        `SELECT p.*, t.title AS todo_title
         FROM pomodoro_sessions p
         LEFT JOIN todos t ON t.id = p.todo_id
         WHERE p.id = ?`,
        [res.lastInsertRowid]
      );
    }
  );

  ipcMain.handle('pomodoro:getSessions', (_e, date?: string) => {
    const db = getDb();
    const targetDate = date || formatDate(new Date());
    return db.all(
      `SELECT p.*, t.title AS todo_title
       FROM pomodoro_sessions p
       LEFT JOIN todos t ON t.id = p.todo_id
       WHERE p.date = ?
       ORDER BY p.ended_at DESC`,
      [targetDate]
    );
  });

  ipcMain.handle('pomodoro:deleteSession', (_e, id: number) => {
    const db = getDb();
    db.transaction(() => {
      const session = db.get<{
        id: number;
        todo_id: number | null;
        mode: string;
        duration_seconds: number;
        date: string;
        completed: number;
      }>('SELECT id, todo_id, mode, duration_seconds, date, completed FROM pomodoro_sessions WHERE id = ?', [
        id,
      ]);
      if (!session) return;

      const remove = () => db.run('DELETE FROM pomodoro_sessions WHERE id = ?', [id]);
      if (session.mode === 'focus' || session.mode === 'stopwatch') {
        changeFocusSession(db, session.date, session.todo_id, remove);
      } else {
        remove();
      }
    });
  });

  ipcMain.handle('pomodoro:getStats', () => {
    const db = getDb();
    const today = formatDate(new Date());

    const days = dailyFocus(db);
    const byDate = new Map(days.map(day => [day.date, day]));
    const totalSeconds = days.reduce((total, day) => total + day.seconds, 0);

    const dailyChart = [];
    let weekMinutes = 0;
    for (let i = 6; i >= 0; i--) {
      const dt = new Date();
      dt.setDate(dt.getDate() - i);
      const dStr = formatDate(dt);
      const row = byDate.get(dStr);
      const minutes = row?.minutes ?? 0;
      weekMinutes += minutes;
      dailyChart.push({
        date: dStr,
        label: dStr.slice(5),
        minutes,
        count: row?.count ?? 0,
      });
    }

    const sessionsToday = db.all(
      `SELECT p.*, t.title AS todo_title
       FROM pomodoro_sessions p
       LEFT JOIN todos t ON t.id = p.todo_id
       WHERE p.date = ?
       ORDER BY p.ended_at DESC`,
      [today]
    );

    return {
      todayCount: byDate.get(today)?.count ?? 0,
      todayMinutes: byDate.get(today)?.minutes ?? 0,
      weekMinutes,
      totalMinutes: Math.round(totalSeconds / 60),
      sessionsToday,
      dailyChart,
    };
  });
}
