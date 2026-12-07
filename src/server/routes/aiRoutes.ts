import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthedRequest } from '../auth.ts';
import { getAgentCapabilities, runAIAgentTurn } from '../services/aiAgentService.ts';

const router = Router();

router.get('/status', requireAuth, (req: AuthedRequest, res) => {
  const caps = getAgentCapabilities(req.authUser!.role);
  return res.json({
    configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    model: 'gemini-4-hydrogen',
    role: req.authUser!.role,
    userName: req.authUser!.fullName,
    ...caps,
  });
});

router.post('/chat', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    message: z.string().trim().min(1, 'Please enter a message').max(4000),
    currentPath: z.string().trim().max(200).optional(),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'model']),
          text: z.string().max(8000),
        })
      )
      .max(30)
      .optional()
      .default([]),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat request' });
  }

  try {
    const result = await runAIAgentTurn({
      message: parsed.data.message,
      history: parsed.data.history,
      currentPath: parsed.data.currentPath,
      user: req.authUser!,
      ipAddress: req.ip,
    });
    return res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI assistant request failed';
    console.error('[AI Agent] Error:', err);
    if (msg.includes('GEMINI_API_KEY is not configured')) {
      return res.status(503).json({
        error: 'Gemini API key is not configured. Please check GEMINI_API_KEY in Settings > Secrets.',
      });
    }
    if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
      return res.status(403).json({
        error: 'Gemini API authentication failed. Please check GEMINI_API_KEY in Settings > Secrets.',
      });
    }
    if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
      return res.status(429).json({
        error: 'AI quota limit reached. Please wait a moment or check your API quota in Settings > Secrets.',
      });
    }
    if (/503|UNAVAILABLE|high demand|overloaded/i.test(msg)) {
      return res.status(503).json({
        error: 'The AI service is temporarily busy due to high demand. Please try again in a few seconds.',
      });
    }
    return res.status(500).json({ error: msg });
  }
});

export default router;
