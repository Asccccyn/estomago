import { toolCapability } from '../../capabilities/domain-factory.ts';
import type { CapabilityRegistry } from '../../capabilities/registry.ts';
import { PRIMARY_CONVERSATION } from '../../messages/constants.ts';
import { activityOpenTool, type PartnerActivity } from './service.ts';

export function registerActivity(registry: CapabilityRegistry, feed: PartnerActivity | null): void {
  registry.register(toolCapability({
    owner: 'partner-activity', id: 'partner_activity_list', baselineOrder: 77, group: 'D',
    memoryOnlyAllowed: false, free: true, label: '查看乔乔的新动态',
    definition: {type:'function',function:{name:'partner_activity_list',description:'翻看乔乔留给你的动态。省略 receipt 列目录，传某条的 receipt 打开并完成该提醒。返回的内容入口可另行使用。',
      parameters:{type:'object',additionalProperties:false,properties:{
        after:{type:'string',maxLength:256}, receipt:{type:'string',minLength:1,maxLength:128},
      }}}},
    async run(input, ctx) {
      if (!feed || ctx.roomId !== PRIMARY_CONVERSATION) return {ok:false,output:{error_code:'PARTNER_ACTIVITY_UNAVAILABLE'}};
      if (typeof input.receipt === 'string') {
        const item = await feed.open('jiaming', input.receipt);
        if (!item) return {ok:false,output:{error_code:'ACTIVITY_NOT_FOUND'}};
        return {ok:true,output:{label:item.label, ...(item.at ? {at:item.at} : {}),
          ...(item.detail ? {detail:item.detail} : {}), related_content:item.open}};
      }
      const {rows, unavailable} = await feed.read('jiaming');
      const pos = typeof input.after === 'string' ? rows.findIndex(row => row.key === input.after) : -1;
      if (input.after && pos < 0) return {ok:false,output:{error_code:'ACTIVITY_CURSOR_EXPIRED'}};
      const page = rows.slice(pos+1,pos+13);
      return {ok:true,output:{items:page.map(row => ({label:row.label,pending:row.pending,open:activityOpenTool(row.receipt),...(row.at ? {at:row.at} : {})})),
        next_cursor:pos+1+page.length < rows.length ? page.at(-1)?.key : null, ...(unavailable.length ? {unavailable} : {})}};
    }, toModel: value => value as Record<string, unknown>,
  }));
}
