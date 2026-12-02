import type { Db } from '../db/connection.ts';

export const VOICE_WITHOUT_TRANSCRIPT = '[语音消息：本条无转写，原音频已保留]';

// These publications store the exact TTS script as their canonical message body.
export function isSynthesizedVoice(speaker: string, clientMessageId: string | null): boolean {
  return speaker === 'assistant' && /^voice-(say|design|preview):/.test(clientMessageId ?? '');
}

/** A generated reply can copy a legacy history block. Suppress only a separate
 * trailing copy proven by an assistant voice publication in the same turn. */
export function withoutPublishedVoiceEcho(db: Db, conversationId: string, turnId: string, text: string): string {
  let end = text.trimEnd();
  if (!end.endsWith(VOICE_WITHOUT_TRANSCRIPT)) return text;
  const rows = db.prepare(`SELECT m.client_message_id, r.content FROM messages m
    JOIN message_revisions r ON r.message_id=m.id AND r.revision=1
    WHERE m.conversation_id=? AND m.turn_id=? AND m.speaker='assistant' AND m.kind='voice'`
  ).all(conversationId, turnId) as { client_message_id: string | null; content: string }[];
  const scripts = rows.filter(r => isSynthesizedVoice('assistant', r.client_message_id) && r.content.trim())
    .map(r => r.content.trim()).sort((a,b) => b.length - a.length);
  let visible = text;
  while (end.endsWith(VOICE_WITHOUT_TRANSCRIPT)) {
    do { end = end.slice(0, -VOICE_WITHOUT_TRANSCRIPT.length).trimEnd(); }
    while (end.endsWith(VOICE_WITHOUT_TRANSCRIPT));
    const script = scripts.find(s => end === s || end.endsWith('\n\n' + s));
    if (!script) break;
    visible = end.slice(0, -script.length).trimEnd();
    end = visible;
  }
  return visible;
}
