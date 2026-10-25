/** Every half hour of the day as `HH:MM` (00:00 … 23:30), plus 24:00 for a closing time at midnight. One dropdown for hours and minutes together (Owner, 25 Okt 2026). */
export function halfHourOptions(current = ''): { value: string; label: string }[] {
  const times: string[] = [];
  for (let minutes = 0; minutes <= 24 * 60; minutes += 30) times.push(String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0'));
  // A time saved earlier that is not on the half hour (e.g. 07:15) stays selectable instead of silently disappearing.
  if (current && !times.includes(current)) times.push(current);
  times.sort();
  return times.map((time) => ({ value: time, label: time }));
}
