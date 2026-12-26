import { generateCharacterResponse, buildStudyFallbackGreeting, isErrorLikeAssistantContent } from './api';

export const STUDY_PRAYER_INSTRUCTION =
  'IMPORTANT: When beginning this study session, you MUST start with a sincere prayer about the lesson topic (2-3 sentences). After the prayer, greet the student warmly, introduce the lesson, and guide them through the discussion questions.';

export function buildStudyIntroRequest(hasStudyPrompt: boolean): string {
  return hasStudyPrompt
    ? `Begin this Bible study session now. CRITICAL: You MUST start with a prayer about this lesson's topic. After the prayer, follow any other instructions in the Study Prompt section above. The prayer should be sincere, relevant to the lesson topic, and about 2-3 sentences. Then greet the student and introduce the lesson.`
    : `Begin this Bible study session now. Start with a brief prayer about the lesson topic (2-3 sentences), then greet the student warmly and introduce what you'll be studying together.`;
}

export function ensureStudyPrayerInstruction(prompt: string): string {
  const text = String(prompt || '').trim();
  if (!text) return STUDY_PRAYER_INSTRUCTION;
  if (text.includes('MUST start with a sincere prayer') || text.includes('start with a brief prayer') || text.includes('MUST start with a prayer')) {
    return text;
  }
  return `${text}\n\n${STUDY_PRAYER_INSTRUCTION}`;
}

export async function generateStudyOpening(options: {
  characterName: string;
  persona: string;
  lessonPrompt: string;
  lessonTitle?: string | null;
  hasStudyPrompt?: boolean;
}): Promise<{ text: string; usedFallback: boolean }> {
  const lessonPrompt = ensureStudyPrayerInstruction(options.lessonPrompt);
  const introRequest = buildStudyIntroRequest(!!options.hasStudyPrompt);
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const text = await generateCharacterResponse(
        options.characterName,
        options.persona,
        [
          { role: 'system', content: lessonPrompt },
          { role: 'user', content: introRequest },
        ],
      );
      if (text && !isErrorLikeAssistantContent(text)) {
        return { text, usedFallback: false };
      }
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }

  console.warn('[studyIntro] Opening generation failed, using fallback:', lastError);
  return {
    text: buildStudyFallbackGreeting(options.characterName, options.lessonTitle),
    usedFallback: true,
  };
}

export function chatHasAssistantOpening(messages: Array<{ role: string; content?: string }>): boolean {
  return (messages || []).some(
    (m) => m.role === 'assistant' && m.content && !isErrorLikeAssistantContent(m.content),
  );
}
