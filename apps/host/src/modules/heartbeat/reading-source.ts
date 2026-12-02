import type { AntinomyClient } from '../../integrations/antinomy/client.ts';
import { PRIMARY_CONVERSATION } from '../../messages/constants.ts';
import type { HeartbeatSource } from '../../../../../packages/contracts/src/heartbeat.ts';
import type { HeartbeatSourceAdapter } from './sources.ts';

export function readingHighlightSource(client: Pick<AntinomyClient, 'call'>): HeartbeatSourceAdapter {
  const kind = 'ext:reading-highlight', namespace = 'antinomy';
  return {
    kind, namespace, enabled: room => room === PRIMARY_CONVERSATION,
    async list(room, signal) {
      const refs: HeartbeatSource[] = [];
      const cursors = new Set<string>();
      let after: string | null = null;
      do {
        const result = await client.call('shared_reading_activity',
          {view: 'highlights', limit: 200, ...(after ? {after} : {})}, false, signal);
        if (!result.ok || !Array.isArray(result.value.items)) return null;
        for (const item of result.value.items) {
          if (typeof item.id !== 'string' || typeof item.revision !== 'string') return null;
          refs.push({kind, namespace, id: item.id, revision: item.revision,
            identity: 'antinomy:highlight:' + item.id, permissionScope: room});
        }
        const cursor: unknown = result.value.next_cursor;
        if (cursor !== null && (typeof cursor !== 'string' || !cursor || cursors.has(cursor))) return null;
        after = cursor;
        if (after) cursors.add(after);
      } while (after && !signal.aborted);
      return signal.aborted ? null : refs;
    },
    async resolve(source, room, signal) {
      if (room !== PRIMARY_CONVERSATION) return {status: 'forbidden'};
      const result = await client.call('shared_reading_activity', {view: 'highlight', highlight_id: source.id}, false, signal);
      if (!result.ok) return {status: 'unavailable'};
      const item = result.value.item as Record<string, unknown> | null;
      if (!item || item.id !== source.id || item.selected_by !== 'qiaoqiao') return {status: 'forbidden'};
      if (item.revision !== source.revision) return {status: 'revision_unavailable'};
      if (typeof item.selected_text !== 'string' || typeof item.book_title !== 'string') return {status: 'unavailable'};
      const page = typeof item.display_page === 'number' && Number.isSafeInteger(item.display_page) && item.display_page > 0
        ? '第 ' + item.display_page + ' 页' : '章内第 ' + item.page + ' 页';
      const text = '乔乔在《' + item.book_title + '》' + page + '划下的书中原文：\n' + item.selected_text;
      return {status: 'available', text, assetIds: [], imageIds: []};
    },
    async dispatch(action, operationId, id, revision, signal) {
      const result = await client.call('shared_reading_highlight_dispatch',
        { action, operation_id: operationId, highlight_id: id, ...(revision ? { revision } : {}) }, true, signal);
      if (!result.ok || result.value.operation_id !== operationId) return 'unavailable';
      if (result.value.phase === 'stale') return 'stale';
      return result.value.phase === (action === 'acquire' ? 'active' : 'released') ? 'confirmed' : 'unavailable';
    },
  };
}
