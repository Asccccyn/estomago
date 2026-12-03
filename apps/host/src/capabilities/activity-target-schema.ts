import type { HostToolSpec } from './contracts.ts';

export const readingMessageTarget = { type:'string', minLength:1, maxLength:100,
  description:'可选，精确读取属于此讨论的这条消息。' };
export const starResponseTarget = { type:'string', minLength:1, maxLength:64,
  description:'可选，动态回执中的原回应 ID，必须同时指定 star_id。' };
export const starResponseAfter = { type:'string', minLength:1, maxLength:64,
  description:'详情下页返回的 response_after。必须同时指定 star_id，不与 response_id 同用。' };

/** Add the new precise read arguments to already frozen contracts without
 * modifying the stored catalog or enabling a new capability. Previous-wire
 * comparison and newly sent definitions must use this same projection. */
export function projectActivityTarget(spec: HostToolSpec): HostToolSpec {
  const definition = spec.function;
  const star = definition.name === 'wishstar_read';
  const field = star ? 'response_id' : definition.name === 'reading_get_thread' ? 'message_id' : undefined;
  const properties = definition.parameters.properties as Record<string,unknown> | undefined;
  if (!field || !properties || (field in properties && (!star || 'response_after' in properties))) return spec;
  // Older native windows advertise only the compact argument shape. Their
  // complete execution schema comes from the frozen catalog separately.
  const compact = definition.description === '';
  const schema = compact ? {type:'string'} : star ? starResponseTarget : readingMessageTarget;
  const newProperties = {...properties,[field]:properties[field] ?? schema,
    ...(star ? {response_after:compact?{type:'string'}:starResponseAfter} : {})};
  return {...spec,function:{...definition,
    description:compact ? '' : definition.description+(star ? ' response_id 精确读一条回应；response_after 只用于详情返回的下一页。均须有 star_id。' : ' 填 message_id 可精确读取该条消息；不要与分页游标同时填写。'),
    parameters:{...definition.parameters,properties:newProperties,
      ...(star && !compact ? {dependencies:{...(definition.parameters.dependencies as Record<string,unknown> | undefined),response_id:['star_id'],response_after:['star_id']},
        not:{required:['response_id','response_after']}} : {})},
  }};
}
