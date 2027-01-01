import type { LocalDatabase } from './database';

type Totals = { minutes: number; pomodoros: number };

// 存量汇总可能包括没有原始会话的导入记录。变动前扣除可重建部分，变动后再加回。
// 先按待办或日期汇总秒数，再舍入一次，避免逐条取整产生漂移。
function sessions(db: LocalDatabase, key: 'todo_id' | 'date', value: number | string): Totals {
  return db.get<Totals>(
    `SELECT ROUND(COALESCE(SUM(duration_seconds), 0) / 60.0) AS minutes,
            COUNT(CASE WHEN mode = 'focus' AND completed = 1 THEN 1 END) AS pomodoros
       FROM pomodoro_sessions WHERE ${key} = ? AND mode IN ('focus', 'stopwatch')`,
    [value]
  )!;
}

export function todoFocusBase(db: LocalDatabase, id: number) {
  const todo = db.get<{ actual_minutes: number; actual_pomodoros: number }>(
    'SELECT actual_minutes, actual_pomodoros FROM todos WHERE id = ?', [id]
  );
  if (!todo) return null;
  const live = sessions(db, 'todo_id', id);
  return {
    minutes: Math.max(0, todo.actual_minutes - live.minutes),
    pomodoros: Math.max(0, todo.actual_pomodoros - live.pomodoros),
  };
}

export function refreshTodoFocus(db: LocalDatabase, id: number, base: Totals, updatedAt: string) {
  const live = sessions(db, 'todo_id', id);
  db.run('UPDATE todos SET actual_minutes = ?, actual_pomodoros = ?, updated_at = ? WHERE id = ?',
    [base.minutes + live.minutes, base.pomodoros + live.pomodoros, updatedAt, id]);
}

export function changeFocusSession<T>(db: LocalDatabase, date: string, todoId: number | null, change: () => T): T {
  const todoBase = todoId ? todoFocusBase(db, todoId) : null;
  const checkin = db.get<{ focus_minutes: number }>('SELECT focus_minutes FROM checkins WHERE date = ?', [date]);
  const dateBase = checkin ? Math.max(0, checkin.focus_minutes - sessions(db, 'date', date).minutes) : null;
  const result = change();
  if (todoId && todoBase) refreshTodoFocus(db, todoId, todoBase, new Date().toISOString());
  if (dateBase !== null) {
    db.run('UPDATE checkins SET focus_minutes = ? WHERE date = ?',
      [dateBase + sessions(db, 'date', date).minutes, date]);
  }
  return result;
}

// 签到已包含当日会话，只补足超过可重建时长的部分。未签到日期仍取会话明细。
export function dailyFocus(db: LocalDatabase, start = '', end = '9999-12-31') {
  return db.all<{ date: string; minutes: number; count: number; seconds: number }>(
    `WITH daily AS (
       SELECT date, SUM(duration_seconds) AS seconds, COUNT(*) AS cnt, 0 AS stored
       FROM pomodoro_sessions WHERE mode IN ('focus','stopwatch') AND date BETWEEN ? AND ? GROUP BY date
       UNION ALL
       SELECT date, 0, 0, focus_minutes FROM checkins WHERE date BETWEEN ? AND ?
     )
     SELECT date, MAX(MAX(stored), ROUND(SUM(seconds) / 60.0)) AS minutes, SUM(cnt) AS count,
            SUM(seconds) + 60 * MAX(0, MAX(stored) - ROUND(SUM(seconds) / 60.0)) AS seconds
     FROM daily GROUP BY date`, [start, end, start, end]
  );
}
