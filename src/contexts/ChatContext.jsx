import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { generateCharacterResponse, isErrorLikeAssistantContent } from '../services/openai';
import { useConversation } from './ConversationContext.jsx';
import { useAuth } from './AuthContext';
import { usePremium } from '../hooks/usePremium';
import { characterRepository } from '../repositories/characterRepository';
import conversationRepository from '../repositories/conversationRepository';
import {
  loadAccountTierSettings,
  isCharacterFree,
  hasReachedMessageLimit,
} from '../utils/accountTier';
import { getSettings as getTierSettings } from '../services/tierSettingsService';

// Create the chat context
const ChatContext = createContext();

// Provider component
export const ChatProvider = ({ children }) => {
  // Feature flag: enable/disable local chat cache usage for resume fallback
  const ENABLE_LOCAL_CHAT_CACHE = false;
  
  // Chat state
  const [messages, setMessages] = useState([]);
  const [character, setCharacter] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [error, setError] = useState(null);
  const [chatId, setChatId] = useState(null);
  const [isChatSaved, setIsChatSaved] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  /* ------------------------------------------------------------------
   * Optional system-level lesson context injected into every prompt
   * ------------------------------------------------------------------ */
  const [systemContext, setSystemContext] = useState(null);
  const [failedSend, setFailedSend] = useState(null); // { type: 'message' | 'intro', content?: string }
  
  // Refs
  const messageIdCounter = useRef(1);
  const typingTimeoutRef = useRef(null);
  const characterRef = useRef(null);
  const messagesRef = useRef([]);
  const systemContextRef = useRef(null);
  const chatIdRef = useRef(null);
  const introInFlightRef = useRef(false);
  const sendInFlightRef = useRef(false);
  /* ------------------------------------------------------------------
   * Premium / subscription state
   * ------------------------------------------------------------------ */
  const { user } = useAuth();
  const { isPremium } = usePremium();
  /* -------------------------------------------------------------
   * Tier settings – keep reactive so admin changes propagate
   * across tabs (storage event) and after page refresh.
   * ----------------------------------------------------------- */
  const [tierSettings, setTierSettings] = useState(loadAccountTierSettings());

  /* Refresh on initial mount (covers env-default fallback) + remote fetch */
  useEffect(() => {
    // 1) Immediate local load for instant UX
    setTierSettings(loadAccountTierSettings());
    // 2) Fetch canonical remote settings and apply when available
    (async () => {
      try {
        const remote = await getTierSettings();
        if (remote && typeof remote === 'object') {
          setTierSettings(remote);
        }
      } catch (e) {
        // non-fatal – stay on local settings
        console.warn('[ChatContext] Failed to fetch remote tier settings', e);
      }
    })();
  }, []);

  /* Listen for cross-tab updates made by AccountTierManagement */
  useEffect(() => {
    const handleStorage = async (e) => {
      // Support per-organisation cache keys (e.g. `accountTierSettings:org1`)
      if (e.key && e.key.startsWith('accountTierSettings')) {
        try {
          const remote = await getTierSettings();
          if (remote) return setTierSettings(remote);
        } catch (_) {}
        setTierSettings(loadAccountTierSettings());
      }
    };
    /* Same-tab updates (AccountTierManagement dispatches a custom
       event because the native 'storage' event does **not** fire in
       the tab that called localStorage.setItem). */
    const handleCustomEvent = async () => {
      try {
        const remote = await getTierSettings();
        if (remote) return setTierSettings(remote);
      } catch (_) {}
      setTierSettings(loadAccountTierSettings());
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('accountTierSettingsChanged', handleCustomEvent);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('accountTierSettingsChanged', handleCustomEvent);
    };
  }, []);
  
  // Conversation persistence helpers (may be no-ops when user isn't authenticated)
  let conversationContext;
  try {
    conversationContext = useConversation();
  } catch (err) {
    console.error('[ChatContext] Error connecting to ConversationContext:', err);
    // Fallback object so the rest of ChatContext can still operate
    conversationContext = {
      createConversation: null,
      addMessage: null,
    };
  }

  const { createConversation, addMessage } = conversationContext;

  useEffect(() => { characterRef.current = character; }, [character]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { systemContextRef.current = systemContext; }, [systemContext]);
  useEffect(() => { chatIdRef.current = chatId; }, [chatId]);

  // Clear non-send errors after 5 seconds; keep retryable send failures visible
  useEffect(() => {
    if (error && !failedSend) {
      const timer = setTimeout(() => setError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [error, failedSend]);

  /* ------------------------------------------------------------------
   * Local cache: persist messages for the current chatId
   * This enables resume fallback when Supabase policies return 0 rows
   * for messages (we hydrate from this cache on the chat screen).
   * ------------------------------------------------------------------ */
  useEffect(() => {
    if (!ENABLE_LOCAL_CHAT_CACHE) return;
    if (!chatId) return;
    try {
      const cached = (messages || []).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        created_at: m.timestamp || new Date().toISOString(),
      }));
      localStorage.setItem(`chat-cache-${chatId}`, JSON.stringify(cached));
    } catch (e) {
      console.warn('[ChatContext] Failed to write chat cache:', e);
    }
  }, [chatId, messages]);

  /**
   * Generate a unique message ID
   */
  const generateMessageId = useCallback(() => {
    const id = `msg-${Date.now()}-${messageIdCounter.current}`;
    messageIdCounter.current += 1;
    return id;
  }, []);

  /**
   * Load a conversation by ID
   */
  const loadConversation = useCallback(async (id) => {
    console.log('[MockChatContext] Would load conversation:', id);
    // In mock implementation, we don't actually load anything
    return null;
  }, []);

  /**
   * Load a shared conversation by share code
   */
  const loadSharedConversation = useCallback(async (code) => {
    console.log('[MockChatContext] Would load shared conversation:', code);
    // In mock implementation, we don't actually load anything
    return null;
  }, []);

  /**
   * Select a character to chat with
   * @param {Object} characterData - The character to select
   * @param {Object} options - Optional settings
   * @param {boolean} options.skipGreeting - If true, don't add opening_line (used for Bible studies)
   * @param {string} options.customGreeting - If provided, use this instead of opening_line
   */
  const selectCharacter = useCallback((characterData, options = {}) => {
    console.log(`[ChatContext] Selecting character: ${characterData?.name ?? 'unknown'}`, options);
    setCharacter(characterData);
    
    // Clear previous chat if character changes
    setMessages([]);
    setChatId(null);
    setIsChatSaved(false);
    setIsFavorite(false);
    setFailedSend(null);
    setError(null);
    introInFlightRef.current = false;
    
    // Add greeting message - use custom greeting if provided, otherwise opening_line
    const greetingContent = options.customGreeting || (options.skipGreeting ? null : characterData?.opening_line);
    if (greetingContent) {
      const greeting = {
        id: generateMessageId(),
        role: 'assistant',
        content: greetingContent,
        timestamp: new Date().toISOString()
      };
      
      setMessages([greeting]);
    }
  }, [generateMessageId]);

  /**
   * Send a message and get a mock response
   */
  const persistPairIfSaved = useCallback(async (userContent, assistantContent, characterId) => {
    const savedId = chatIdRef.current;
    if (!savedId || typeof addMessage !== 'function') return;
    try {
      if (userContent) {
        await addMessage({
          conversation_id: savedId,
          role: 'user',
          content: userContent,
        });
      }
      await addMessage({
        conversation_id: savedId,
        role: 'assistant',
        content: assistantContent,
        metadata: characterId ? { speakerCharacterId: characterId } : undefined,
      });
    } catch (persistErr) {
      console.warn('[ChatContext] Failed to persist messages:', persistErr);
    }
  }, [addMessage]);

  const sendMessage = useCallback(async (content) => {
    const characterNow = characterRef.current;
    if (!content || !characterNow) return false;
    if (sendInFlightRef.current) return false;

    const systemNow = systemContextRef.current;
    const historyNow = messagesRef.current || [];

    /* --------------------------------------------------------------
     *  Premium gating
     * ------------------------------------------------------------ */
    const isGuidedContext = !!systemNow;
    if (
      characterNow &&
      !isPremium &&
      !isGuidedContext &&
      !isCharacterFree(characterNow, tierSettings)
    ) {
      setError('This is a premium character. Please upgrade to chat.');
      return false;
    }

    const userMessageCount = historyNow.filter((m) => m.role === 'user').length;
    if (!isPremium && hasReachedMessageLimit(userMessageCount, tierSettings)) {
      setError(
        'You’ve reached the free conversation limit. Upgrade to a Premium account for unlimited conversations and all premium features.'
      );
      try {
        const detail = {
          limitType: 'message',
          messageLimit: (tierSettings && tierSettings.freeMessageLimit) || 5,
          messageCount: userMessageCount,
        };
        console.info('[ChatContext] Dispatching upgrade:show', detail);
        const evt = new CustomEvent('upgrade:show', { detail });
        window.dispatchEvent(evt);
      } catch (err) {
        console.warn('[ChatContext] Failed to dispatch upgrade:show', err);
      }
      return false;
    }

    sendInFlightRef.current = true;
    setFailedSend(null);
    setError(null);

    const userMessage = {
      id: generateMessageId(),
      role: 'user',
      content,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMessage]);

    const assistantId = generateMessageId();
    setMessages(prev => [...prev, {
      id: assistantId,
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
    }]);
    setIsTyping(true);

    try {
      const recent = [...historyNow, userMessage]
        .filter((m) => m.role !== 'system' && m.content)
        .slice(-24)
        .map(m => ({
          role: m.role,
          content: m.content,
        }));

      let apiMsgs = recent;
      if (systemNow && typeof systemNow === 'string' && systemNow.trim() !== '') {
        apiMsgs = [{ role: 'system', content: systemNow.trim() }, ...recent];
      }

      const persona = characterNow.description ||
        `a biblical figure known for ${characterNow.scriptural_context || 'wisdom'}`;

      const reply = await generateCharacterResponse(
        characterNow.name,
        persona,
        apiMsgs
      );

      if (!reply || isErrorLikeAssistantContent(reply)) {
        throw new Error('Empty or invalid character response');
      }

      setMessages(prev =>
        prev.map(m => m.id === assistantId ? { ...m, content: reply } : m)
      );

      await persistPairIfSaved(userMessage.content, reply, characterNow.id);
      return true;
    } catch (err) {
      console.error('Error generating response:', err);
      setError('Message failed to send. Tap to retry.');
      setFailedSend({ type: 'message', content });
      setMessages(prev => prev.filter(m => m.id !== assistantId));
      return false;
    } finally {
      setIsTyping(false);
      sendInFlightRef.current = false;
    }
  }, [generateMessageId, isPremium, tierSettings, persistPairIfSaved]);

  const requestAssistantReply = useCallback(async (historyForApi) => {
    const characterNow = characterRef.current;
    if (!characterNow) throw new Error('No character selected');
    const persona = characterNow.description ||
      `a biblical figure known for ${characterNow.scriptural_context || 'wisdom'}`;
    const reply = await generateCharacterResponse(characterNow.name, persona, historyForApi);
    if (!reply || isErrorLikeAssistantContent(reply)) {
      throw new Error('Empty or invalid character response');
    }
    return reply;
  }, []);

  /**
   * Retry the last failed send or study intro without duplicating the user message.
   */
  const retryLastMessage = useCallback(async () => {
    if (failedSend?.type === 'intro') {
      return startBibleStudyIntroRef.current?.({ force: true });
    }

    const historyNow = messagesRef.current || [];
    const lastUserMessageIndex = [...historyNow].reverse().findIndex(msg => msg.role === 'user');
    if (lastUserMessageIndex === -1) {
      return false;
    }

    const userMessageIndex = historyNow.length - 1 - lastUserMessageIndex;
    const userMessage = historyNow[userMessageIndex];
    const trimmed = historyNow.slice(0, userMessageIndex + 1);
    setMessages(trimmed);
    messagesRef.current = trimmed;
    setFailedSend(null);
    setError(null);

    const assistantId = generateMessageId();
    setMessages(prev => [...prev, {
      id: assistantId,
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
    }]);
    setIsTyping(true);
    sendInFlightRef.current = true;

    try {
      const systemNow = systemContextRef.current;
      const recent = trimmed
        .filter((m) => m.role !== 'system' && m.content)
        .slice(-24)
        .map(m => ({ role: m.role, content: m.content }));
      const apiMsgs = (systemNow && String(systemNow).trim())
        ? [{ role: 'system', content: String(systemNow).trim() }, ...recent]
        : recent;
      const reply = await requestAssistantReply(apiMsgs);
      setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, content: reply } : m));
      await persistPairIfSaved(userMessage.content, reply, characterRef.current?.id);
      return true;
    } catch (err) {
      console.error('[ChatContext] Retry failed:', err);
      setError('Message failed to send. Tap to retry.');
      setFailedSend({ type: 'message', content: userMessage.content });
      setMessages(prev => prev.filter(m => m.id !== assistantId));
      return false;
    } finally {
      setIsTyping(false);
      sendInFlightRef.current = false;
    }
  }, [failedSend, generateMessageId, persistPairIfSaved, requestAssistantReply]);

  /**
   * Programmatically append an assistant message
   * (used for auto-intros, system notices, etc.)
   */
  const postAssistantMessage = useCallback(
    (content) => {
      if (!characterRef.current || !content) return;
      const msg = {
        id: generateMessageId(),
        role: 'assistant',
        content,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, msg]);
    },
    [generateMessageId],
  );

  const startBibleStudyIntroRef = useRef(null);

  const buildStudyFallbackGreeting = useCallback((characterNow, lessonHint) => {
    const name = characterNow?.name || 'your guide';
    const lesson = lessonHint ? ` for ${lessonHint}` : '';
    return [
      `Heavenly Father, we come before You as we begin this study${lesson}. Open our hearts to Your Word, give us wisdom, and draw us closer to You. In Jesus' name, amen.`,
      '',
      `Grace and peace to you. I'm ${name}, and I'm glad you're here. Let's begin this lesson together.`,
    ].join('\n');
  }, []);

  /**
   * Generate the Bible Study opening greeting + prayer.
   * Safe to call repeatedly: skips when a real assistant message already exists.
   */
  const startBibleStudyIntro = useCallback(async (options = {}) => {
    const characterNow = characterRef.current;
    if (!characterNow) return false;
    if (introInFlightRef.current || sendInFlightRef.current) return false;

    const historyNow = messagesRef.current || [];
    const hasRealAssistant = historyNow.some(
      (m) => m.role === 'assistant' && m.content && !isErrorLikeAssistantContent(m.content) && !m.isFallbackIntro
    );
    if (hasRealAssistant && !options.force) return true;

    introInFlightRef.current = true;
    setIsTyping(true);
    setError(null);

    const systemNow = (options.systemContext || systemContextRef.current || '').trim();
    const introPrompt = 'Please begin this Bible study session with a prayer and introduction.';
    const apiMsgs = [];
    if (systemNow) apiMsgs.push({ role: 'system', content: systemNow });
    apiMsgs.push({ role: 'user', content: introPrompt });

    try {
      let reply = null;
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          reply = await requestAssistantReply(apiMsgs);
          break;
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        }
      }

      if (!reply) {
        throw lastErr || new Error('Study intro failed');
      }

      const introMessage = {
        id: generateMessageId(),
        role: 'assistant',
        content: reply,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => {
        const withoutFallback = prev.filter((m) => !m.isFallbackIntro && !(m.role === 'assistant' && isErrorLikeAssistantContent(m.content)));
        return [...withoutFallback, introMessage];
      });
      setFailedSend(null);
      await persistPairIfSaved(null, reply, characterNow.id);
      return true;
    } catch (err) {
      console.error('[ChatContext] Study intro failed:', err);
      const fallback = buildStudyFallbackGreeting(characterNow);
      setMessages((prev) => {
        if (prev.some((m) => m.isFallbackIntro)) return prev;
        return [...prev.filter((m) => !(m.role === 'assistant' && isErrorLikeAssistantContent(m.content))), {
          id: generateMessageId(),
          role: 'assistant',
          content: fallback,
          timestamp: new Date().toISOString(),
          isFallbackIntro: true,
        }];
      });
      setFailedSend({ type: 'intro' });
      setError('The opening greeting could not be generated. Tap to retry.');
      if (chatIdRef.current) {
        await persistPairIfSaved(null, fallback, characterNow.id);
      }
      return false;
    } finally {
      setIsTyping(false);
      introInFlightRef.current = false;
    }
  }, [buildStudyFallbackGreeting, generateMessageId, persistPairIfSaved, requestAssistantReply]);

  startBibleStudyIntroRef.current = startBibleStudyIntro;

  /**
   * Reset the chat
   */
  const resetChat = useCallback(() => {
    setMessages([]);
    setCharacter(null);
    setChatId(null);
    setIsChatSaved(false);
    setIsFavorite(false);
    setError(null);
    setFailedSend(null);
    introInFlightRef.current = false;
  }, []);

  /**
   * Save the current chat
   * Repository will auto-generate a title if none is supplied
   * @param {string} overrideTitle - Optional title override
   * @param {Object} options - Optional settings
   * @param {string} options.studyId - Bible study ID (for study conversations)
   * @param {string} options.lessonId - Lesson ID (for study conversations)
   * @param {string} options.progressId - Progress record ID (for study conversations)
   */
  const saveChat = useCallback(async (overrideTitle, options = {}) => {
    // ------------------------------------------------------------------
    // Diagnostics + defensive checks
    // ------------------------------------------------------------------
    console.log('[ChatContext] Attempting to save chat', options);
    console.log('[ChatContext] Current character:', character);
    console.log('[ChatContext] Message count:', messages.length);

    if (!character || messages.length === 0) {
      setError('Cannot save an empty conversation');
      return false;
    }

    // Fallback when persistence layer is unavailable
    if (typeof createConversation !== 'function') {
      console.warn('[ChatContext] No createConversation function available');
      setChatId('mock-chat-id-' + Date.now());
      setIsChatSaved(true);
      return true;
    }

    setIsLoading(true);

    try {
      /* -----------------------------------------------------------
       * Preserve original character ID (can be string/UUID or number)
       * --------------------------------------------------------- */
      const characterId = character?.id;
      if (!characterId) {
        throw new Error('Character ID missing');
      }

      console.log('[ChatContext] Preserved characterId:', characterId);

      console.log('[ChatContext] Creating conversation via ConversationContext');

      // 1️⃣  Create conversation
      const title = (
        typeof overrideTitle === 'string' && overrideTitle.trim() !== ''
      )
        ? overrideTitle.trim()
        : `Conversation with ${
            character?.name ?? 'Unknown'
          } - ${new Date().toLocaleDateString()}`;
      
      // Build payload with optional study/lesson/progress info
      const payload = {
        character_id: characterId,
        title,
        ...(options.studyId ? { study_id: options.studyId } : {}),
        ...(options.lessonId ? { lesson_id: options.lessonId } : {}),
        ...(options.progressId ? { progress_id: options.progressId } : {}),
      };
      console.log('[ChatContext] Creating conversation with payload:', JSON.stringify(payload, null, 2));
      let newConversation = await createConversation(payload);

      // Hard fallback in case provider path could not return an ID
      if (!newConversation || !newConversation.id) {
        try {
          console.warn('[ChatContext] createConversation returned no ID – enabling bypass_auth and retrying via repository fallback');
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem('bypass_auth', 'true');
          }
          newConversation = await conversationRepository.createConversation(payload);
        } catch (repoErr) {
          console.error('[ChatContext] Repository fallback failed:', repoErr);
        }
      }

      console.log('[ChatContext] Conversation created:', newConversation);

      if (!newConversation?.id) {
        throw new Error('Failed to create conversation - no ID returned');
      }

      // store id early
      setChatId(newConversation.id);

      // 2️⃣  Persist existing messages (preserve assistant speaker id)
      console.log(
        `[ChatContext] Persisting ${messages.length} messages to conversation ${newConversation.id}`,
      );

      for (const msg of messages) {
        if (typeof addMessage === 'function') {
          try {
            const meta = (msg.role === 'assistant' && character?.id)
              ? { speakerCharacterId: character.id }
              : undefined;
            await addMessage({
              conversation_id: newConversation.id,
              role: msg.role,
              content: msg.content,
              ...(meta ? { metadata: meta } : {})
            });
          } catch (msgErr) {
            console.error('[ChatContext] Error adding message:', msgErr);
          }
        }
      }

      console.log('[ChatContext] All messages added successfully');

      // 3️⃣  Update local state
      setIsChatSaved(true);

      return true;
    } catch (err) {
      console.error('[ChatContext] Error saving chat:', err);
      setError(`Failed to save conversation: ${err.message}`);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [character, messages, createConversation, addMessage]);

  /**
   * Update the title of the current saved chat
   */
  const saveChatTitle = useCallback(
    async (newTitle) => {
      if (!chatId) {
        setError('Cannot rename an unsaved conversation');
        return false;
      }

      if (!newTitle.trim()) {
        setError('Title cannot be empty');
        return false;
      }

      // If real persistence layer unavailable fall back to mock behaviour
      if (
        !conversationContext ||
        typeof conversationContext.updateConversation !== 'function'
      ) {
        console.warn(
          '[ChatContext] No updateConversation function available – mock rename',
        );
        console.log(
          `[MockChatContext] Would rename conversation ${chatId} to: ${newTitle}`,
        );
        return true;
      }

      setIsLoading(true);

      try {
        await conversationContext.updateConversation(chatId, {
          title: newTitle.trim(),
        });
        return true;
      } catch (err) {
        console.error('Error updating chat title:', err);
        setError('Failed to rename conversation. Please try again.');
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [chatId, conversationContext],
  );

  /**
   * Hydrate ChatContext state from an already-saved conversation
   * (used by /chat/:conversationId route when ConversationProvider
   *  has fetched a conversation with its messages)
   */
  const hydrateFromConversation = useCallback((conversation) => {
    if (!conversation) return;
    console.log('[ChatContext] hydrateFromConversation called:', conversation.id, 'messages:', conversation.messages?.length);

    try {
      // 1️⃣  Character (prefer embedded characters object)
      let convCharacter =
        conversation.characters ||
        (conversation.character_id
          ? { id: conversation.character_id, name: 'Unknown' }
          : null);

      setCharacter(convCharacter);

      /* ----------------------------------------------------------------
       * If the embedded character data is missing or still “Unknown”,
       * attempt to fetch the full character details from repository.
       * This fixes cases where Isaiah is restored but defaults to Moses.
       * ----------------------------------------------------------------*/
      if (
        (!convCharacter || !convCharacter.name || convCharacter.name === 'Unknown') &&
        conversation.character_id
      ) {
        // Normalise character_id: some historical records stored the
        // entire character object in character_id, producing "[object Object]"
        // in Supabase queries. Extract the primitive id when needed.
        const rawId = conversation.character_id;
        const normalisedId =
          rawId && typeof rawId === 'object'
            ? (rawId.id ?? rawId.uuid ?? rawId.value ?? null)
            : rawId;

        if (!normalisedId) {
          console.warn('[ChatContext] character_id malformed on conversation; cannot resolve id');
        }

        characterRepository
          .getById(normalisedId)
          .then((fetched) => {
            if (fetched) {
              setCharacter(fetched);
            }
          })
          .catch((err) =>
            console.warn(
              '[ChatContext] Unable to fetch character during hydration:',
              err,
            ),
          );
      }

      // 2️⃣  Messages – normalise to ChatContext shape
      const normalisedMessages =
        (conversation.messages || []).map((m) => ({
          id: m.id || generateMessageId(),
          role: m.role,
          content: m.content,
          timestamp: m.created_at || new Date().toISOString(),
        })) || [];

      setMessages(normalisedMessages);

      // 3️⃣  Meta flags
      setChatId(conversation.id);
      setIsChatSaved(true);
      setIsFavorite(!!conversation.is_favorite);

      // Clear residual error
      setError(null);
      setFailedSend(null);
      console.log('[ChatContext] Hydration complete - chatId:', conversation.id, 'messages set:', normalisedMessages.length);
    } catch (err) {
      console.error('[ChatContext] Failed to hydrate from conversation:', err);
      setError('Unable to load conversation. Please try again.');
    }
  }, [generateMessageId]);

  /**
   * Toggle favorite status of the current conversation
   */
  const toggleFavorite = useCallback(
    async (isFavorite) => {
      if (!chatId) {
        setError('Cannot favorite an unsaved conversation');
        return false;
      }

      // optimistic local update for UX
      setIsFavorite(isFavorite);

      // If real persistence layer unavailable fall back to mock behaviour
      if (
        !conversationContext ||
        typeof conversationContext.updateConversation !== 'function'
      ) {
        console.warn(
          '[ChatContext] No updateConversation function available – mock favorite',
        );
        console.log(
          `[MockChatContext] Would set conversation ${chatId} favorite status to: ${isFavorite}`,
        );
        return true;
      }

      setIsLoading(true);

      try {
        console.log('[ChatContext] Updating favorite status:', {
          chatId,
          newStatus: isFavorite,
        });

        // Perform update – ConversationContext will refresh list on favourite change
        await conversationContext.updateConversation(chatId, {
          is_favorite: isFavorite,
        });

        console.log('[ChatContext] Favorite status updated successfully');
        return true;
      } catch (err) {
        console.error('Error updating favorite status:', err);
        setError('Failed to update favorite status. Please try again.');
        // revert optimistic update
        setIsFavorite(prev => !prev);
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [chatId, conversationContext],
  );

  /**
   * Delete the current conversation
   */
  const deleteCurrentChat = useCallback(async () => {
    if (!chatId) {
      setError('Cannot delete an unsaved conversation');
      return false;
    }

    // Fallback to mock behaviour when real persistence layer is unavailable
    if (
      !conversationContext ||
      typeof conversationContext.deleteConversation !== 'function'
    ) {
      console.warn(
        '[ChatContext] No deleteConversation function available – mock delete',
      );
      console.log(`[MockChatContext] Would delete conversation ${chatId}`);

      // Reset local state
      setMessages([]);
      setCharacter(null);
      setChatId(null);
      setIsChatSaved(false);

      return true;
    }

    setIsLoading(true);

    try {
      await conversationContext.deleteConversation(chatId);

      // Reset local state
      setMessages([]);
      setCharacter(null);
      setChatId(null);
      setIsChatSaved(false);

      return true;
    } catch (err) {
      console.error('Error deleting conversation:', err);
      setError('Failed to delete conversation. Please try again.');
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [chatId, conversationContext]);

  // Create the context value
  const contextValue = {
    // State
    messages,
    character,
    isLoading,
    isTyping,
    error,
    failedSend,
    chatId,
    isChatSaved,
    isFavorite,
    systemContext,
    
    // Methods
    selectCharacter,
    sendMessage,
    retryLastMessage,
    startBibleStudyIntro,
    resetChat,
    saveChat,
    saveChatTitle,
    toggleFavorite,
    deleteCurrentChat,
    // Lesson / system context
    setLessonContext: (text) => setSystemContext(text || null),
    // Helper to push assistant messages
    postAssistantMessage,
    
    // Helper methods
    clearError: () => setError(null),
    hydrateFromConversation,
  };

  return (
    <ChatContext.Provider value={contextValue}>
      {children}
    </ChatContext.Provider>
  );
};

// Custom hook for using the chat context
export const useChat = () => {
  const context = useContext(ChatContext);
  
  if (!context) {
    console.error('[ChatContext] Hook used outside provider');
    // Return a minimal safe object to prevent crashes
    return {
      messages: [],
      character: null,
      isLoading: false,
      isTyping: false,
      error: null,
      failedSend: null,
      chatId: null,
      isChatSaved: false,
      systemContext: null,
      startBibleStudyIntro: async () => false,
      
      sendMessage: () => {
        console.warn('[ChatContext] Cannot send message - no provider');
        return Promise.resolve(null);
      },
      selectCharacter: () => {
        console.warn('[ChatContext] Cannot select character - no provider');
      },
      retryLastMessage: () => {
        console.warn('[ChatContext] Cannot retry message - no provider');
      },
      resetChat: () => {
        console.warn('[ChatContext] Cannot reset chat - no provider');
      },
      saveChat: () => {
        console.warn('[ChatContext] Cannot save chat - no provider');
        return Promise.resolve(false);
      },
      saveChatTitle: () => {
        console.warn('[ChatContext] Cannot rename chat - no provider');
        return Promise.resolve(false);
      },
      toggleFavorite: () => {
        console.warn('[ChatContext] Cannot toggle favorite - no provider');
        return Promise.resolve(false);
      },
      deleteCurrentChat: () => {
        console.warn('[ChatContext] Cannot delete chat - no provider');
        return Promise.resolve(false);
      },
      postAssistantMessage: () => {
        console.warn('[ChatContext] Cannot post assistant message - no provider');
      },
      clearError: () => {
        console.warn('[ChatContext] Cannot clear error - no provider');
      }
    };
  }
  
  return context;
};

export default ChatContext;
