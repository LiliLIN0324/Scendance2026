import { z } from 'zod';

export const conversationSessionBubbleSchema = z.strictObject({
  id: z.string().trim().min(1).max(120), role: z.enum(['user','agent']), text: z.string().max(40000),
  meta: z.string().max(400).optional(), warn: z.string().max(400).optional(), amber: z.boolean().optional(), long: z.boolean().optional(),
  image: z.string().max(200000).optional(), modelConversation: z.boolean().optional(), outdoorQuestion: z.literal(true).optional(),
  materialQueries: z.array(z.string().max(200)).max(20).optional(), alertStamp: z.string().max(80).optional(), alertTone: z.enum(['warn','muted']).optional(),
});
export const conversationSessionSchema = z.strictObject({
  id: z.string().trim().min(1).max(120), title: z.string().trim().min(1).max(80), createdAt: z.number().int().nonnegative(), updatedAt: z.number().int().nonnegative(), favorite: z.boolean(),
  activityKey: z.string().trim().min(1).max(240), projectId: z.string().uuid().nullable(), memo: z.string().max(12000).nullable(), bubbles: z.array(conversationSessionBubbleSchema).max(60),
});
export const conversationSessionListResponseSchema = z.strictObject({sessions:z.array(conversationSessionSchema).max(40),activeId:z.string().nullable()});
const sessionScope = {projectId:z.string().uuid().nullable(),activityKey:z.string().trim().min(1).max(240)};
export const conversationSessionRequestSchema = z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('list'),...sessionScope}),
  z.strictObject({action:z.literal('upsert'),...sessionScope,session:conversationSessionSchema,expectedUpdatedAt:z.number().int().nonnegative().optional()}),
  z.strictObject({action:z.literal('delete'),...sessionScope,sessionId:z.string().trim().min(1).max(120),expectedUpdatedAt:z.number().int().nonnegative()}),
]);
export const conversationSessionActiveRequestSchema = z.strictObject({action:z.literal('active'),...sessionScope,activeId:z.string().trim().min(1).max(120).nullable()});
export const CONVERSATION_SESSION_MAX_BYTES=1_000_000;
export type ConversationSession = z.infer<typeof conversationSessionSchema>;
export type ConversationSessionRequest = z.infer<typeof conversationSessionRequestSchema>;
export type ConversationSessionListResponse = z.infer<typeof conversationSessionListResponseSchema>;
