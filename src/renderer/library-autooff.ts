// The Auto-off feature: pick an amount of time, and the PC shuts down after it.
//
// The timer itself runs in the core, so closing this window changes nothing;
// the page only shows it counting down.

import type { AutoOffState } from '../shared/types';
import { el, fmtClock, fmtTime, readerEl, view } from './library-common.js';

const PRESETS = [15, 30, 45, 60, 90, 120, 180];
const MAX_MINUTES = 24 * 60;

const autoOff: {
  state: AutoOffState;
  /** The time picked but not started, in minutes. */
  picked: number;
  message: string;
  /** Rewrites whatever on screen depends on the time of day. */
  tick: (() => void) | null;
} = { state: { endsAt: null, minutes: 0 }, picked: 60, message: '', tick: null };

const fmtMinutes = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
};

/** The time of day, with the weekday when it is not today. */
function fmtWhen(ms: number): string {
  const date = new Date(ms);
  const today = date.toDateString() === new Date().toDateString();
  return today ? fmtTime(date) : `${fmtTime(date)} on ${date.toLocaleDateString([], { weekday: 'long' })}`;
}

export function setAutoOff(state: AutoOffState): void {
  autoOff.state = state;
  if (view.mode === 'autooff') draw();
}

export async function renderAutoOff(): Promise<void> {
  autoOff.message = '';
  draw();
  setAutoOff(await window.library.autoOff.get());
}

async function start(): Promise<void> {
  const result = await window.library.autoOff.start(autoOff.picked).catch(() => ({ ok: false, reason: undefined }));
  autoOff.message = result.ok ? '' : (result.reason ?? 'The timer could not be started.');
  setAutoOff(await window.library.autoOff.get());
}

function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function runningView(endsAt: number): HTMLElement {
  const box = el('div', 'ao-box');
  const clock = el('div', 'ao-clock');
  // The reader is a live region; a clock read out every second is not wanted.
  clock.setAttribute('role', 'timer');
  clock.setAttribute('aria-live', 'off');
  autoOff.tick = () => {
    clock.textContent = fmtClock((endsAt - Date.now()) / 1000);
  };
  box.append(
    clock,
    el('div', 'ao-when', `Your PC shuts down at ${fmtWhen(endsAt)}.`),
    button('button danger', 'Cancel auto-off', () => void window.library.autoOff.cancel().then(setAutoOff)),
  );
  return box;
}

function pickerView(): HTMLElement {
  const box = el('div', 'ao-box');
  const presets = el('div', 'ao-presets');
  const chips = PRESETS.map((minutes) => {
    const chip = button('button', fmtMinutes(minutes), () => {
      autoOff.picked = minutes;
      fillInputs();
      update();
    });
    presets.append(chip);
    return { minutes, chip };
  });

  const number = (max: number, label: string): HTMLInputElement => {
    const input = el('input', 'ao-number');
    input.type = 'number';
    input.min = '0';
    input.max = String(max);
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => {
      autoOff.picked = Math.round((Number(hours.value) || 0) * 60 + (Number(mins.value) || 0));
      update();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !go.disabled) void start();
    });
    return input;
  };
  const hours = number(24, 'Hours');
  const mins = number(59, 'Minutes');
  const custom = el('div', 'ao-custom');
  custom.append(hours, el('span', '', 'hours'), mins, el('span', '', 'minutes'));

  const when = el('div', 'ao-when');
  when.setAttribute('aria-live', 'off');
  const go = button('button primary', 'Start timer', () => void start());

  const fillInputs = (): void => {
    hours.value = String(Math.floor(autoOff.picked / 60));
    mins.value = String(autoOff.picked % 60);
  };
  const update = (): void => {
    const valid = autoOff.picked >= 1 && autoOff.picked <= MAX_MINUTES;
    go.disabled = !valid;
    when.textContent = valid
      ? `Your PC would shut down at ${fmtWhen(Date.now() + autoOff.picked * 60_000)}.`
      : 'Pick a time between 1 minute and 24 hours.';
    for (const { minutes, chip } of chips) chip.setAttribute('aria-pressed', String(minutes === autoOff.picked));
  };
  autoOff.tick = update;
  fillInputs();
  box.append(presets, custom, when, go);
  return box;
}

function draw(): void {
  const doc = el('div', 'doc');
  doc.append(
    el('h1', '', 'Auto-off'),
    el('p', 'settings-lead', 'Pick an amount of time, and your PC shuts itself down when it runs out.'),
  );
  if (autoOff.message) doc.append(el('div', 'notice notice-warn', autoOff.message));
  const { endsAt } = autoOff.state;
  doc.append(
    endsAt === null ? pickerView() : runningView(endsAt),
    el(
      'p',
      'ao-note',
      'You get a notification 5 minutes and 1 minute before. The PC stays awake until then, and a recording in progress is saved first. Every app is forced to close, so anything unsaved is lost. Quitting Minarrador cancels the timer.',
    ),
  );
  autoOff.tick?.();
  readerEl.replaceChildren(doc);
}

setInterval(() => {
  if (view.mode === 'autooff') autoOff.tick?.();
}, 1000);
