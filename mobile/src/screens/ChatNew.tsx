import React, { useCallback } from 'react';
import { SafeAreaView, Text, TextInput, TouchableOpacity, View, FlatList, Image, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect, useRoute } from '@react-navigation/native';
import { useAuth } from '../contexts/AuthContext';
import { chat } from '../lib/chat';
import { getOwnerSlug, getTierSettings, isCharacterFree, isPremiumUser } from '../lib/tier';
import { isLocalPremiumActive } from '../lib/iap';
import { getSiteSettingsForUser } from '../lib/settings';
import { Alert, Linking, Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { theme } from '../theme';
import { getFavoriteCharacterIds, setFavoriteCharacter } from '../lib/favorites';
import { generateCharacterResponse } from '../lib/api';
import { getBestCharacterName } from '../utils/characterSuggestions';

const CURATED_BOOKS = ['Genesis','Exodus','Psalms','Proverbs','Gospels','Acts','Romans','Hebrews'];

interface ReadingPlanContext {
  planTitle: string;
  planSlug: string;
  dayNumber?: number;
  dayTitle?: string;
  reflectionPrompt?: string;
  suggestedCharacter?: string;
  highlightedVerses?: string;
  highlightedText?: string;
}

interface BibleContext {
  reference: string;
  translation: string;
  text: string;
}

interface RouteParams {
  initialMessage?: string;
  bibleContext?: BibleContext;
  readingPlanContext?: ReadingPlanContext;
}

export default function ChatNew() {
  const { user } = useAuth();
  const nav = useNavigation<any>();
  const route = useRoute();
  const params = (route.params || {}) as RouteParams;
  const insets = useSafeAreaInsets();
  const [title, setTitle] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [characters, setCharacters] = React.useState<any[]>([]);
  const [activeLetter, setActiveLetter] = React.useState<string>('');
  const [filterMode, setFilterMode] = React.useState<'all' | 'favorites' | 'ot' | 'nt' | 'group'>('all');
  const [selectedGroup, setSelectedGroup] = React.useState<string>('');
  const [favIds, setFavIds] = React.useState<Set<string>>(new Set());
  const [siteSettings, setSiteSettings] = React.useState<{ defaultFeaturedCharacterId: string | null; enforceAdminDefault: boolean }>({ defaultFeaturedCharacterId: null, enforceAdminDefault: false });
  // Categories row removed for clarity and speed

  // Load favorites when screen comes into focus (syncs with My Walk changes)
  useFocusEffect(
    useCallback(() => {
      let mounted = true;
      (async () => {
        if (!user) { setFavIds(new Set()); return; }
        try {
          const favs = await getFavoriteCharacterIds(user.id);
          if (mounted) setFavIds(favs);
        } catch {}
      })();
      return () => { mounted = false; };
    }, [user])
  );

  // Load site settings (featured character + enforcement)
  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const s = await getSiteSettingsForUser(user?.id);
        if (active) setSiteSettings({ defaultFeaturedCharacterId: s.defaultFeaturedCharacterId, enforceAdminDefault: !!s.enforceAdminDefault });
      } catch {}
    })();
    return () => { active = false; };
  }, [user?.id]);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        // Get user's org slug for filtering
        const ownerSlug = await getOwnerSlug(user?.id);
        
        let query = supabase
          .from('characters')
          .select('id,name,description,avatar_url,opening_line,persona_prompt,is_visible,bible_book,owner_slug')
          .or('is_visible.is.null,is_visible.eq.true')
          .or(`owner_slug.eq.${ownerSlug},owner_slug.eq.default`);
        if (search && search.trim()) {
          query = query.ilike('name', `%${search}%`) as any;
        }
        if (activeLetter) {
          query = query.ilike('name', `${activeLetter}%`) as any;
        }
        // no category filter
        const { data } = await query.order('name');
        
        // Merge: org-specific characters override default characters with same name
        const charactersByName = new Map<string, any>();
        for (const char of (data || [])) {
          if (char.owner_slug === 'default' || !char.owner_slug) {
            charactersByName.set(char.name.toLowerCase(), char);
          }
        }
        for (const char of (data || [])) {
          if (char.owner_slug === ownerSlug && ownerSlug !== 'default') {
            charactersByName.set(char.name.toLowerCase(), char);
          }
        }
        let out = Array.from(charactersByName.values()).sort((a, b) => a.name.localeCompare(b.name));
        // enforce featured pin if configured
        if (siteSettings.enforceAdminDefault && siteSettings.defaultFeaturedCharacterId) {
          const fid = String(siteSettings.defaultFeaturedCharacterId);
          const idx = out.findIndex((c: any) => String(c.id) === fid);
          if (idx > 0) {
            out = [out[idx], ...out.slice(0, idx), ...out.slice(idx + 1)];
          }
        }
        if (filterMode === 'favorites' && user) {
          const ids = favIds;
          out = out.filter((c: any) => ids.has(String(c.id)));
        } else if (filterMode === 'ot') {
          // Old Testament characters
          const otBooks = ['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth', '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi'];
          out = out.filter((c: any) => c.bible_book && otBooks.some(b => c.bible_book?.toLowerCase().includes(b.toLowerCase())));
        } else if (filterMode === 'nt') {
          // New Testament characters
          const ntBooks = ['Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', 'Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians', 'Thessalonians', 'Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', 'Peter', 'Jude', 'Revelation', 'Gospel', 'Gospels'];
          out = out.filter((c: any) => c.bible_book && ntBooks.some(b => c.bible_book?.toLowerCase().includes(b.toLowerCase())));
        } else if (filterMode === 'group' && selectedGroup) {
          out = out.filter((c: any) => c.bible_book?.toLowerCase().includes(selectedGroup.toLowerCase()));
        }
        if (active) setCharacters(out);
      } catch {}
    })();
    return () => { active = false; };
  }, [search, activeLetter, filterMode, selectedGroup, user, favIds, siteSettings.defaultFeaturedCharacterId, siteSettings.enforceAdminDefault]);

  // Auto-start chat with suggested character when coming from reading plan with highlighted verses
  React.useEffect(() => {
    if (!params.readingPlanContext?.suggestedCharacter || !user) return;
    
    let active = true;
    (async () => {
      try {
        const planCtx = params.readingPlanContext!;
        const characterName = planCtx.suggestedCharacter!;
        
        // Find the character
        const { data: charData } = await supabase
          .from('characters')
          .select('id,name,avatar_url,persona_prompt,opening_line')
          .ilike('name', `%${characterName}%`)
          .limit(1)
          .maybeSingle();
        
        if (!charData || !active) return;
        
        // Create chat with reading plan context
        const chatTitle = planCtx.dayNumber 
          ? `${planCtx.planTitle} - Day ${planCtx.dayNumber}`
          : `${planCtx.planTitle}`;
        
        const newChat = await chat.createChat(user.id, String(charData.id), chatTitle);
        
        // Build system prompt with highlighted verses context
        const systemPrompt = [
          `READING PLAN CONTEXT:`,
          `Plan: "${planCtx.planTitle}"`,
          planCtx.dayNumber ? `Day ${planCtx.dayNumber}: ${planCtx.dayTitle || ''}` : '',
          planCtx.highlightedVerses ? `\nThe user highlighted these verses: ${planCtx.highlightedVerses}` : '',
          planCtx.highlightedText ? `\nHighlighted text:\n"${planCtx.highlightedText}"` : '',
          planCtx.reflectionPrompt ? `\nReflection Question: ${planCtx.reflectionPrompt}` : '',
          `\nINSTRUCTIONS:`,
          `You are ${charData.name}, discussing the verses the user highlighted.`,
          `1. Acknowledge the specific verses they selected.`,
          `2. Share your perspective on these verses, especially if they relate to your biblical story.`,
          `3. Ask what drew them to these particular verses.`,
          `4. Guide a meaningful discussion about the spiritual truths in these passages.`,
          `Keep responses warm, conversational, and spiritually encouraging.`
        ].filter(Boolean).join('\n');
        
        await chat.addMessage(newChat.id, systemPrompt, 'system');
        
        // Generate character-led opening about the highlighted verses
        try {
          const introPrompt = `The reader just highlighted ${planCtx.highlightedVerses || 'some verses'} while reading ${planCtx.planTitle}${planCtx.dayNumber ? ` - Day ${planCtx.dayNumber}` : ''}. Warmly acknowledge their selection and share why these verses are meaningful. If they relate to your own story, mention that. Ask what drew them to these particular verses. Keep it conversational (3-4 sentences).`;
          
          const introResponse = await generateCharacterResponse(
            charData.name,
            charData.persona_prompt || '',
            [{ role: 'user', content: introPrompt }]
          );
          await chat.addMessage(newChat.id, introResponse, 'assistant');
        } catch {
          // Fallback
          const fallback = `I see you've been reading ${planCtx.planTitle}${planCtx.dayNumber ? ` - Day ${planCtx.dayNumber}` : ''} and highlighted ${planCtx.highlightedVerses || 'some verses'}. I'd love to discuss these passages with you. What stood out to you in what you read?`;
          await chat.addMessage(newChat.id, fallback, 'assistant');
        }
        
        if (active) {
          nav.navigate('ChatDetail', { 
            chatId: newChat.id, 
            character: charData,
            fromPlan: { slug: planCtx.planSlug, title: planCtx.planTitle, dayNumber: planCtx.dayNumber }
          });
        }
      } catch (e) {
        console.error('Error auto-starting reading plan chat:', e);
      }
    })();
    
    return () => { active = false; };
  }, [params.readingPlanContext, user]);

  // Handle bibleContext (verse selection from Bible reader without reading plan)
  React.useEffect(() => {
    if (!params.bibleContext || params.readingPlanContext) return; // Skip if already handled by readingPlanContext
    
    let active = true;
    (async () => {
      try {
        const ctx = params.bibleContext!;
        console.log('[ChatNew] Handling bibleContext:', ctx.reference);
        
        // Parse book from reference (e.g., "Genesis 1:1-3" -> "Genesis")
        const bookMatch = ctx.reference.match(/^(\d?\s*[A-Za-z]+)/);
        const bookName = bookMatch ? bookMatch[1].trim() : 'Genesis';
        console.log('[ChatNew] Parsed book:', bookName);
        
        // Get suggested character based on the book
        const characterName = getBestCharacterName([{ book: bookName, chapter: 1 }], '');
        console.log('[ChatNew] Suggested character:', characterName);
        
        // Find the character
        let { data: charData } = await supabase
          .from('characters')
          .select('id,name,avatar_url,persona_prompt,opening_line')
          .ilike('name', `%${characterName}%`)
          .limit(1)
          .maybeSingle();
        
        // Fallback to Chat Guide if no character found
        if (!charData) {
          console.log('[ChatNew] Character not found, trying Chat Guide');
          const { data: fallbackChar } = await supabase
            .from('characters')
            .select('id,name,avatar_url,persona_prompt,opening_line')
            .ilike('name', '%Chat Guide%')
            .limit(1)
            .maybeSingle();
          charData = fallbackChar;
        }
        
        if (!charData || !active) {
          console.log('[ChatNew] No character found, cannot start chat');
          return;
        }
        
        console.log('[ChatNew] Using character:', charData.name);
        
        if (user) {
          // Logged in user - create persistent chat
          const chatTitle = `Discussion: ${ctx.reference}`;
          const newChat = await chat.createChat(user.id, String(charData.id), chatTitle);
          
          // Build system prompt with verse context
          const systemPrompt = [
            `BIBLE VERSE CONTEXT:`,
            `Reference: ${ctx.reference} (${ctx.translation})`,
            `\nSelected verses:\n"${ctx.text}"`,
            `\nINSTRUCTIONS:`,
            `You are ${charData.name}, discussing the verses the user selected.`,
            `1. Acknowledge the specific verses they selected.`,
            `2. Share your perspective on these verses, especially if they relate to your biblical story.`,
            `3. Ask what drew them to these particular verses.`,
            `4. Guide a meaningful discussion about the spiritual truths in these passages.`,
            `Keep responses warm, conversational, and spiritually encouraging.`
          ].join('\n');
          
          await chat.addMessage(newChat.id, systemPrompt, 'system');
          
          // Generate character-led opening
          try {
            const introPrompt = `The reader just selected ${ctx.reference} from the Bible. Warmly acknowledge their selection and share why these verses are meaningful. If they relate to your own story, mention that. Ask what drew them to these particular verses. Keep it conversational (3-4 sentences).`;
            
            const introResponse = await generateCharacterResponse(
              charData.name,
              charData.persona_prompt || '',
              [{ role: 'user', content: introPrompt }]
            );
            await chat.addMessage(newChat.id, introResponse, 'assistant');
          } catch {
            const fallback = `I see you've selected ${ctx.reference}. These are wonderful verses! I'd love to discuss what stood out to you and explore their meaning together.`;
            await chat.addMessage(newChat.id, fallback, 'assistant');
          }
          
          if (active) {
            nav.navigate('ChatDetail', { chatId: newChat.id, character: charData });
          }
        } else {
          // Anonymous user - ephemeral chat with verse context
          const verseContext = {
            reference: ctx.reference,
            translation: ctx.translation,
            text: ctx.text,
          };
          
          if (active) {
            nav.navigate('ChatDetail', { 
              character: charData, 
              ephemeral: true,
              verseContext,
            });
          }
        }
      } catch (e) {
        console.error('Error auto-starting verse chat:', e);
      }
    })();
    
    return () => { active = false; };
  }, [params.bibleContext, user]);

  // Categories kept small and curated for speed and legibility

  async function start(c: any) {
    if (c && c.is_visible === false) {
      Alert.alert('Unavailable', 'This character is not available.');
      return;
    }
    // Gate by character if not premium and not in free list (only check if user is logged in)
    if (user) {
      try {
        const premium = (Platform.OS === 'ios' ? (await isLocalPremiumActive()) : await isPremiumUser(user.id));
        if (!premium) {
          const slug = await getOwnerSlug(user.id);
          const s = await getTierSettings(slug);
          if (!isCharacterFree(s, { id: c.id, name: c.name })) {
            Alert.alert('Premium required', `${c.name} is a premium character. Sign in with a Premium account to continue.`, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Premium access', onPress: () => (nav as any).navigate('Paywall') }
            ]);
            return;
          }
        }
      } catch {}
    }
    setLoading(true);
    try {
      if (user) {
        // Logged in user - create persistent chat
        const newChat = await chat.createChat(user.id, String(c.id), title.trim() || `Chat with ${c.name}`);
        // add opening line if available
        if (c.opening_line) {
          try { await chat.addMessage(newChat.id, c.opening_line, 'assistant'); } catch {}
        }
        nav.navigate('ChatDetail', { chatId: newChat.id, character: c });
      } else {
        // Anonymous user - navigate to chat without persisting (ephemeral chat)
        nav.navigate('ChatDetail', { character: c, ephemeral: true });
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <View style={{ padding: 16 }}>
        <Text style={{ fontSize: 20, fontWeight: '700', marginBottom: 12, color: theme.colors.accent, fontFamily: 'Cinzel_700Bold' }}>New Chat</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Title (optional)"
          placeholderTextColor={theme.colors.muted}
          style={{ borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface, color: theme.colors.text, borderRadius: 8, paddingHorizontal: 12, height: 44, marginBottom: 12 }}
        />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search characters…"
          placeholderTextColor={theme.colors.muted}
          style={{ borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface, color: theme.colors.text, borderRadius: 8, paddingHorizontal: 12, height: 44 }}
        />
      </View>
      {/* Filter row */}
      <View style={{ height: 44, justifyContent: 'center' }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
          <TouchableOpacity onPress={() => { setFilterMode('all'); setActiveLetter(''); }} style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center', backgroundColor: filterMode === 'all' && !activeLetter ? theme.colors.primary : theme.colors.card }}>
            <Text style={{ color: (filterMode === 'all' && !activeLetter) ? theme.colors.primaryText : theme.colors.text, fontWeight: '700', fontSize: 14 }}>All</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setFilterMode('favorites'); setActiveLetter(''); }} style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center', backgroundColor: filterMode === 'favorites' ? theme.colors.primary : theme.colors.card }}>
            <Text style={{ color: filterMode === 'favorites' ? theme.colors.primaryText : theme.colors.text, fontWeight: '700', fontSize: 14 }}>⭐ Favorites</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setFilterMode('ot'); setActiveLetter(''); }} style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center', backgroundColor: filterMode === 'ot' ? theme.colors.primary : theme.colors.card }}>
            <Text style={{ color: filterMode === 'ot' ? theme.colors.primaryText : theme.colors.text, fontWeight: '700', fontSize: 14 }}>Old Testament</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setFilterMode('nt'); setActiveLetter(''); }} style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center', backgroundColor: filterMode === 'nt' ? theme.colors.primary : theme.colors.card }}>
            <Text style={{ color: filterMode === 'nt' ? theme.colors.primaryText : theme.colors.text, fontWeight: '700', fontSize: 14 }}>New Testament</Text>
          </TouchableOpacity>
          {/* A-Z letters inline */}
          {['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'].map((ltr) => (
            <TouchableOpacity key={ltr} onPress={() => { setFilterMode('all'); setActiveLetter(ltr); }} style={{ width: 32, height: 32, borderRadius: 16, justifyContent: 'center', alignItems: 'center', backgroundColor: activeLetter === ltr ? theme.colors.primary : theme.colors.surface }}>
              <Text style={{ color: activeLetter === ltr ? theme.colors.primaryText : theme.colors.text, fontWeight: '600', fontSize: 13 }}>{ltr}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
      {/* categories pills removed */}
      <FlatList
        data={characters}
        keyExtractor={(i) => String(i.id)}
        contentContainerStyle={{ padding: 12, paddingBottom: 24 + Math.max(insets.bottom, 8) }}
        initialNumToRender={12}
        windowSize={10}
        maxToRenderPerBatch={12}
        removeClippedSubviews
        renderItem={({ item }) => (
          <View style={{ padding: 12, borderRadius: 10, backgroundColor: theme.colors.card, marginBottom: 8 }}>
            <TouchableOpacity disabled={loading} onPress={() => start(item)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Image source={{ uri: item.avatar_url || 'https://faithtalkai.com/downloads/logo-pack/favicons/favicon-180.png' }} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: theme.colors.surface }} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600', color: theme.colors.text }}>{item.name}</Text>
              {item.description ? <Text numberOfLines={2} style={{ color: theme.colors.muted, marginTop: 4 }}>{item.description}</Text> : null}
            </View>
            </TouchableOpacity>
            {user ? (
              <TouchableOpacity onPress={async () => {
                const id = String(item.id);
                const next = !favIds.has(id);
                try {
                  await setFavoriteCharacter(user.id, id, next);
                  const updated = new Set(favIds);
                  if (next) updated.add(id); else updated.delete(id);
                  setFavIds(updated);
                } catch {}
              }} style={{ position: 'absolute', right: 10, top: 10, padding: 4 }}>
                <Text style={{ fontSize: 18, color: favIds.has(String(item.id)) ? '#facc15' : theme.colors.muted, textShadowColor: '#0f172a', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } }}>
                  {favIds.has(String(item.id)) ? '★' : '☆'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}
      />
    </SafeAreaView>
  );
}
