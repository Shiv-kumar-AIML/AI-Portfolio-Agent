import { z } from 'zod';

export const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4000),
});

export const chatRequestSchema = z
  .object({
    messages: z.array(chatMessageSchema).min(1).max(30),
    sessionId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,64}$/, 'sessionId must be 8-64 URL-safe characters')
      .optional(),
  })
  // Zod still runs refinements when `messages` failed min(1), so these must cope with an empty list.
  .refine((body) => body.messages.at(-1)?.role === 'user', {
    message: 'The last message must be from the user',
    path: ['messages'],
  })
  .refine((body) => (body.messages.at(-1)?.content.length ?? 0) <= 2000, {
    message: 'Your message is too long (max 2000 characters)',
    path: ['messages'],
  })
  // Every character is resent to the LLM on each agent step: cap the whole conversation, so a
  // padded history can't burn the token quota every visitor shares.
  .refine((body) => body.messages.reduce((n, m) => n + m.content.length, 0) <= 12000, {
    message: 'This conversation is too long — please start a new chat.',
    path: ['messages'],
  });

export const ragExplainSchema = z.object({
  query: z.string().trim().min(1, 'Type a question').max(200, 'Keep it under 200 characters'),
});

export const contactMessageSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email: z.email('Enter a valid email address').max(200),
  message: z.string().trim().min(5, 'Message is too short').max(2000),
});

export const contactFormSchema = contactMessageSchema.extend({
  // Honeypot: hidden in the form, so only bots fill it in.
  website: z.string().max(200).optional(),
});

export const internalMessageSchema = contactMessageSchema.extend({
  sessionId: z.string().max(64).nullable().optional(),
});

// GitHub repo names: letters, digits, '.', '-', '_' (max 100).
export const repoNameSchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, 'Invalid repository name'),
});

export const messageStatusSchema = z.object({
  status: z.enum(['NEW', 'READ', 'ARCHIVED']),
});

export const validationError = (error: z.ZodError) => ({
  message: error.issues[0]?.message || 'Invalid request',
  issues: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
});

// Errors the ai-service forwards to be emailed to the owner (POST /internal/alerts).
export const internalAlertSchema = z.object({
  title: z.string().trim().min(1).max(300),
  message: z.string().max(4000).optional(),
  details: z.string().max(10000).optional(),
  context: z
    .record(z.string().max(50), z.union([z.string().max(1000), z.number(), z.boolean(), z.null()]))
    .optional(),
});
