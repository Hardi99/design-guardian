import { describe, it, expect } from 'vitest';
import { isCaptureShortcut, captureHint } from './shortcuts.js';

const k = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) =>
  ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, ...mods });

describe('raccourci Capturer', () => {
  it('Ctrl+Entrée (Windows) et ⌘+Entrée (Mac)', () => {
    expect(isCaptureShortcut(k('Enter', { ctrlKey: true }))).toBe(true);
    expect(isCaptureShortcut(k('Enter', { metaKey: true }))).toBe(true);
  });
  it('Entrée seule, avec Maj ou Alt, ou touche maintenue : rien', () => {
    expect(isCaptureShortcut(k('Enter'))).toBe(false);
    expect(isCaptureShortcut(k('Enter', { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isCaptureShortcut(k('Enter', { ctrlKey: true, altKey: true }))).toBe(false);
    expect(isCaptureShortcut({ ...k('Enter', { ctrlKey: true }), repeat: true })).toBe(false);
  });
  it('libellé selon la plateforme', () => {
    expect(captureHint('MacIntel')).toBe('⌘+Entrée');
    expect(captureHint('Win32')).toBe('Ctrl+Entrée');
  });
});
