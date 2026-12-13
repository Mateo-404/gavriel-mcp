import { describe, expect, test } from 'bun:test';
import { type TabVoice, needsClick, roundEnd, roundStart, sanitizeVoice, voiceAppOfHost } from '../src/shared/voice-apps';

const tab = (extra: Partial<TabVoice>): TabVoice => ({ app: 'discord', inCall: true, micMuted: false, deafened: false, camOn: false, at: 0, tabId: 1, ...extra });

describe('Meet y Discord (issue #37)', () => {
  test('solo esos dos sitios', () => {
    expect(voiceAppOfHost('meet.google.com')).toBe('meet');
    expect(voiceAppOfHost('discord.com')).toBe('discord');
    expect(voiceAppOfHost('discord.com.evil.io')).toBeNull();
  });

  test('ronda: ensordece Discord, silencia Meet, no toca lo ya silenciado ni lo que no está en llamada', () => {
    const tabs = [tab({ tabId: 1 }), tab({ tabId: 2, app: 'meet', deafened: null }), tab({ tabId: 3, micMuted: true, deafened: true }), tab({ tabId: 4, inCall: false })];
    const { commands, snapshot } = roundStart(tabs);
    expect(commands).toEqual([
      { tabId: 1, command: { action: 'deafen', on: true } },
      { tabId: 2, command: { action: 'mic', on: true } },
    ]);
    const after = [tab({ tabId: 1, deafened: true, micMuted: true }), tab({ tabId: 2, app: 'meet', deafened: null, micMuted: true }), tab({ tabId: 3, micMuted: true, deafened: true })];
    expect(roundEnd(after, snapshot)).toEqual([
      { tabId: 1, command: { action: 'deafen', on: false } },
      { tabId: 2, command: { action: 'mic', on: false } },
    ]); // la 3 ya estaba ensordecida antes: queda así
  });

  test('pedidos «dejar en»: no aprieta si ya está así ni si no se pudo leer', () => {
    expect(needsClick(tab({ deafened: true }), { action: 'deafen', on: true })).toBe(false);
    expect(needsClick(tab({ deafened: false }), { action: 'deafen', on: true })).toBe(true);
    expect(needsClick(tab({ camOn: null }), { action: 'cam' })).toBe(false);
    expect(needsClick(tab({ micMuted: false }), { action: 'mic' })).toBe(true);
  });

  test('lo que llega se valida', () => {
    expect(sanitizeVoice({ app: 'meet', inCall: true, micMuted: 'x', deafened: true })).toEqual({ app: 'meet', inCall: true, micMuted: null, deafened: null, camOn: null, at: 0 });
    expect(sanitizeVoice({ app: 'zoom' })).toBeNull();
  });
});
