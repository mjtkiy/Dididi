import AsyncStorage from '@react-native-async-storage/async-storage';
import { Audio, InterruptionModeAndroid, InterruptionModeIOS } from 'expo-av';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

type EventType = 'sound' | 'speech';
type SoundEvent = { type: EventType; offsetSeconds: number; durationSeconds: number; intensity: number };
type Session = { id: string; date: string; durationSeconds: number; events: SoundEvent[]; uri?: string | null };

type Segment = { startedAt: number; peakDb: number; samples: number };

const HISTORY_KEY = 'sleepvoice-mobile-history-v1';
const DEMO_EVENTS: SoundEvent[] = [
  { type: 'sound', offsetSeconds: 22, durationSeconds: 2, intensity: 42 },
  { type: 'sound', offsetSeconds: 78, durationSeconds: 4, intensity: 67 },
  { type: 'speech', offsetSeconds: 142, durationSeconds: 7, intensity: 84 },
  { type: 'sound', offsetSeconds: 239, durationSeconds: 3, intensity: 54 },
  { type: 'speech', offsetSeconds: 306, durationSeconds: 5, intensity: 71 },
];

export default function App() {
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [levelDb, setLevelDb] = useState(-60);
  const [events, setEvents] = useState<SoundEvent[]>([]);
  const [history, setHistory] = useState<Session[]>([]);
  const [showDemo, setShowDemo] = useState(false);
  const [permissionReady, setPermissionReady] = useState<boolean | null>(null);

  const startedAt = useRef(0);
  const pausedSeconds = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const segment = useRef<Segment | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(HISTORY_KEY).then((raw) => {
      if (!raw) return;
      try { setHistory(JSON.parse(raw)); } catch { setHistory([]); }
    });
    Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
      staysActiveInBackground: true,
      interruptionModeIOS: InterruptionModeIOS.DoNotMix,
      interruptionModeAndroid: InterruptionModeAndroid.DoNotMix,
      shouldDuckAndroid: false,
      playThroughEarpieceAndroid: false,
    }).catch(() => undefined);
    return () => { if (pollTimer.current) clearInterval(pollTimer.current); };
  }, []);

  useEffect(() => {
    if (!recording || isPaused) return;
    const timer = setInterval(() => {
      setElapsed(Math.max(0, pausedSeconds.current + (Date.now() - startedAt.current) / 1000));
    }, 250);
    return () => clearInterval(timer);
  }, [recording, isPaused]);

  const startRecording = async () => {
    try {
      const permission = await Audio.requestPermissionsAsync();
      setPermissionReady(permission.granted);
      if (!permission.granted) {
        Alert.alert('需要麦克风权限', '请在系统设置中允许夜声访问麦克风，录音才能开始。');
        return;
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: true,
        interruptionModeIOS: InterruptionModeIOS.DoNotMix,
        interruptionModeAndroid: InterruptionModeAndroid.DoNotMix,
        shouldDuckAndroid: false,
        playThroughEarpieceAndroid: false,
      });
      const nextRecording = new Audio.Recording();
      const options = { ...Audio.RecordingOptionsPresets.HIGH_QUALITY, isMeteringEnabled: true } as any;
      await nextRecording.prepareToRecordAsync(options);
      await nextRecording.startAsync();
      setRecording(nextRecording);
      setIsPaused(false);
      setElapsed(0);
      setEvents([]);
      setLevelDb(-60);
      startedAt.current = Date.now();
      pausedSeconds.current = 0;
      segment.current = null;
      beginMetering(nextRecording);
    } catch (error) {
      console.warn(error);
      Alert.alert('暂时无法开始录音', '请确认手机没有被其他应用占用麦克风。');
    }
  };

  const beginMetering = (activeRecording: Audio.Recording) => {
    if (pollTimer.current) clearInterval(pollTimer.current);
    pollTimer.current = setInterval(async () => {
      try {
        const status = await activeRecording.getStatusAsync() as { metering?: number; durationMillis?: number };
        const meter = typeof status.metering === 'number' ? status.metering : -42;
        const currentDb = Math.max(-60, Math.min(0, meter));
        setLevelDb(currentDb);
        const now = typeof status.durationMillis === 'number' ? status.durationMillis : elapsed * 1000;
        if (currentDb > -48) {
          if (!segment.current) segment.current = { startedAt: now, peakDb: currentDb, samples: 0 };
          segment.current.peakDb = Math.max(segment.current.peakDb, currentDb);
          segment.current.samples += 1;
        } else if (segment.current) {
          finishSegment(segment.current, now);
          segment.current = null;
        }
      } catch { /* recording may be stopping */ }
    }, 700);
  };

  const finishSegment = (active: Segment, endMs: number) => {
    const durationMs = Math.max(700, endMs - active.startedAt);
    if (durationMs < 500) return null;
    const nextEvent: SoundEvent = {
      type: durationMs >= 1200 && active.peakDb > -36 ? 'speech' : 'sound',
      offsetSeconds: Math.max(0, Math.round(active.startedAt / 1000)),
      durationSeconds: Math.max(1, Math.round(durationMs / 1000)),
      intensity: Math.max(18, Math.min(96, Math.round((active.peakDb + 60) * 2.1))),
    };
    setEvents((current) => [...current, nextEvent]);
    return nextEvent;
  };

  const togglePause = async () => {
    if (!recording) return;
    try {
      if (isPaused) {
        await recording.startAsync();
        startedAt.current = Date.now();
        setIsPaused(false);
      } else {
        await recording.pauseAsync();
        pausedSeconds.current += (Date.now() - startedAt.current) / 1000;
        setIsPaused(true);
      }
    } catch {
      Alert.alert('录音状态切换失败', '请稍后再试。');
    }
  };

  const stopRecording = async () => {
    if (!recording) return;
    let finalEvents = events;
    try {
      if (segment.current) {
        const closingEvent = finishSegment(segment.current, elapsed * 1000);
        if (closingEvent) finalEvents = [...events, closingEvent];
        segment.current = null;
      }
      if (pollTimer.current) clearInterval(pollTimer.current);
      const finalDuration = Math.max(1, Math.round(isPaused ? pausedSeconds.current : pausedSeconds.current + (Date.now() - startedAt.current) / 1000));
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      const session: Session = { id: String(Date.now()), date: new Date().toISOString(), durationSeconds: finalDuration, events: finalEvents, uri };
      const nextHistory = [session, ...history].slice(0, 10);
      setHistory(nextHistory);
      await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
      setRecording(null);
      setIsPaused(false);
      setElapsed(finalDuration);
      setLevelDb(-60);
      Alert.alert('今晚已记录', `录音 ${formatDuration(finalDuration)}，检测到 ${finalEvents.length} 个声音事件。`);
    } catch (error) {
      console.warn(error);
      setRecording(null);
      Alert.alert('录音已结束', '摘要已保留，音频文件可能因系统权限未能保存。');
    }
  };

  const visibleEvents = showDemo ? DEMO_EVENTS : events;
  const visibleDuration = showDemo ? 360 : Math.max(1, elapsed);
  const speechCount = visibleEvents.filter((event) => event.type === 'speech').length;
  const isRecording = Boolean(recording);

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <View style={styles.topbar}>
          <View style={styles.brandRow}><View style={styles.brandMark}><View style={styles.brandCut} /></View><View><Text style={styles.brand}>夜声</Text><Text style={styles.brandSub}>SLEEPVOICE</Text></View></View>
          <View style={styles.privacyChip}><View style={styles.liveDot} /><Text style={styles.privacyText}>本机分析</Text></View>
        </View>

        <View style={styles.hero}>
          <Text style={styles.eyebrow}>12 月 19 日 · 周六</Text>
          <Text style={styles.title}>今晚，交给夜声。</Text>
          <Text style={styles.heroCopy}>安静地记录一晚。醒来后，看看夜里留下了哪些声音。</Text>
          <Text style={styles.sleepHint}>◔  建议在入睡前开始 · 手机放在床边 1 米内</Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}><View><Text style={styles.kicker}>今晚的记录</Text><Text style={styles.cardTitle}>{isRecording ? (isPaused ? '记录已暂停' : '正在记录今晚') : '还没有开始'}</Text></View><View style={styles.statePill}><View style={[styles.stateDot, isRecording && !isPaused && styles.stateDotLive]} /><Text style={styles.stateText}>{isRecording ? (isPaused ? '已暂停' : '聆听中') : '待机'}</Text></View></View>
          <View style={styles.recorderCenter}>
            <View style={[styles.ring, isRecording && !isPaused && styles.ringActive]}><View style={styles.ringInner}><Text style={styles.wave}>⌁</Text><Text style={styles.db}>{isRecording ? `${Math.round(levelDb)} dB` : '— dB'}</Text></View></View>
            <Text style={styles.timer}>{formatDuration(elapsed)}</Text>
            <Text style={styles.listenCopy}>{isRecording ? (isPaused ? '声音分析已暂停' : '声音分析在本机进行中') : '准备好后，点击下方按钮开始'}</Text>
          </View>
          <Pressable onPress={isRecording ? togglePause : startRecording} style={({ pressed }) => [styles.primaryButton, isRecording && isPaused && styles.secondaryButton, pressed && styles.pressed]}><Text style={[styles.primaryButtonText, isRecording && isPaused && styles.secondaryButtonText]}>{isRecording ? (isPaused ? '▶  继续录音' : 'Ⅱ  暂停录音') : '●  开始记录今晚'}</Text></Pressable>
          {isRecording && <Pressable onPress={stopRecording} style={({ pressed }) => [styles.stopButton, pressed && styles.pressed]}><Text style={styles.stopText}>结束并查看摘要  →</Text></Pressable>}
          <Text style={styles.permissionNote}>ⓘ  首次使用会请求麦克风权限。录音和分析只在此设备上进行。</Text>
        </View>

        <View style={styles.insight}><Text style={styles.insightIcon}>✦</Text><View><Text style={styles.insightTitle}>只记录，不评判。</Text><Text style={styles.insightCopy}>“疑似说话”只是声音特征提示，不是医疗诊断。</Text></View></View>

        <View style={styles.sectionHeader}><View><Text style={styles.kicker}>声音痕迹</Text><Text style={styles.sectionTitle}>今晚的时间线</Text></View><Pressable onPress={() => setShowDemo((value) => !value)}><Text style={styles.link}>{showDemo ? '查看本次' : '查看示例'}</Text></Pressable></View>
        <View style={styles.timelineCard}>{visibleEvents.length === 0 ? <View style={styles.empty}><Text style={styles.emptyOrbit}>◌</Text><Text style={styles.emptyTitle}>录音后，这里会出现声音痕迹</Text><Text style={styles.emptyCopy}>每个点代表一段被检测到的声音</Text></View> : <Timeline events={visibleEvents} duration={visibleDuration} />}</View>

        <View style={[styles.sectionHeader, { marginTop: 34 }]}><View><Text style={styles.kicker}>过去的夜晚</Text><Text style={styles.sectionTitle}>历史摘要</Text></View><Text style={styles.historyCount}>{history.length} 晚</Text></View>
        {history.length === 0 ? <Text style={styles.noHistory}>完成第一晚录音后，摘要会保存在这里。</Text> : history.map((session) => <HistoryCard key={session.id} session={session} />)}
        <Text style={styles.footer}>夜声 SleepVoice  ·  声音留在你的设备里</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Timeline({ events, duration }: { events: SoundEvent[]; duration: number }) {
  return <View><View style={styles.scale}><Text>开始</Text><Text>半夜</Text><Text>醒来前</Text></View><View style={styles.rail}>{events.map((event, index) => <View key={`${event.offsetSeconds}-${index}`} style={[styles.eventDot, event.type === 'speech' && styles.eventSpeech, { left: `${Math.min(97, Math.max(3, (event.offsetSeconds / duration) * 100))}%`, height: Math.max(10, event.intensity * .6) }]} />)}</View><View style={styles.legend}><Text><Text style={styles.aqua}>●</Text> 声音事件</Text><Text><Text style={styles.amber}>●</Text> 疑似说话</Text></View>{events.slice(-4).reverse().map((event, index) => <View style={styles.eventRow} key={`${event.offsetSeconds}-${index}`}><Text style={[styles.eventLabel, event.type === 'speech' && styles.eventLabelSpeech]}><Text style={event.type === 'speech' ? styles.amber : styles.aqua}>●</Text>  {event.type === 'speech' ? '疑似说话' : '声音事件'}</Text><Text style={styles.eventMeta}>{formatDuration(event.offsetSeconds)} · {event.durationSeconds}s · {event.intensity}%</Text></View>)}</View>;
}

function HistoryCard({ session }: { session: Session }) {
  const date = new Date(session.date);
  const speechCount = session.events.filter((event) => event.type === 'speech').length;
  return <View style={styles.historyCard}><View><Text style={styles.historyDate}>{date.getMonth() + 1} 月 {date.getDate()} 日</Text><Text style={styles.historyWeek}>{date.toLocaleDateString('zh-CN', { weekday: 'short' })}</Text></View><View style={styles.metric}><Text style={styles.metricValue}>{formatDuration(session.durationSeconds)}</Text><Text style={styles.metricLabel}>录音时长</Text></View><View style={styles.metric}><Text style={[styles.metricValue, styles.amber]}>{speechCount}</Text><Text style={styles.metricLabel}>疑似说话</Text></View><Text style={styles.arrow}>›</Text></View>;
}

function formatDuration(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#080e18' },
  container: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 42 },
  topbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMark: { width: 31, height: 31, borderWidth: 1, borderColor: '#9de5d2', borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
  brandCut: { width: 14, height: 5, borderTopWidth: 1, borderTopColor: '#9de5d2', borderRadius: 10, transform: [{ rotate: '-25deg' }] },
  brand: { color: '#eef5f4', fontWeight: '700', fontSize: 17, letterSpacing: 1 },
  brandSub: { color: '#8392a5', fontSize: 7, letterSpacing: 2.2 },
  privacyChip: { flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderColor: 'rgba(157,229,210,.18)', backgroundColor: 'rgba(157,229,210,.06)', borderRadius: 20, paddingHorizontal: 11, paddingVertical: 8 },
  privacyText: { color: '#9de5d2', fontSize: 11 },
  liveDot: { width: 6, height: 6, borderRadius: 5, backgroundColor: '#9de5d2' },
  hero: { paddingTop: 65, paddingBottom: 24 },
  eyebrow: { color: '#8392a5', fontSize: 11, letterSpacing: 1, marginBottom: 13 },
  title: { color: '#eef5f4', fontSize: 39, lineHeight: 45, fontWeight: '700', letterSpacing: -2 },
  heroCopy: { color: '#b8c7d1', fontSize: 15, lineHeight: 25, marginTop: 14, maxWidth: 350 },
  sleepHint: { color: '#8392a5', fontSize: 12, marginTop: 18 },
  card: { borderWidth: 1, borderColor: 'rgba(158,189,210,.13)', backgroundColor: '#101c2c', borderRadius: 24, padding: 18, overflow: 'hidden' },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  kicker: { color: '#9de5d2', fontSize: 10, letterSpacing: 1.2, marginBottom: 7, textTransform: 'uppercase' },
  cardTitle: { color: '#eef5f4', fontSize: 19, fontWeight: '700' },
  statePill: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 9, paddingVertical: 7, borderRadius: 15, backgroundColor: 'rgba(0,0,0,.16)' },
  stateDot: { width: 6, height: 6, borderRadius: 5, backgroundColor: '#758493' },
  stateDotLive: { backgroundColor: '#9de5d2' },
  stateText: { color: '#8392a5', fontSize: 11 },
  recorderCenter: { alignItems: 'center', paddingVertical: 28 },
  ring: { width: 154, height: 154, borderWidth: 1, borderColor: 'rgba(157,229,210,.26)', borderRadius: 80, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(157,229,210,.04)' },
  ringActive: { borderColor: '#9de5d2', shadowColor: '#9de5d2', shadowOpacity: .2, shadowRadius: 20, shadowOffset: { width: 0, height: 0 } },
  ringInner: { width: 115, height: 115, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(157,229,210,.2)', borderRadius: 60, alignItems: 'center', justifyContent: 'center', gap: 8 },
  wave: { color: '#9de5d2', fontSize: 38, lineHeight: 38 },
  db: { color: '#8392a5', fontSize: 11 },
  timer: { color: '#eef5f4', fontSize: 24, letterSpacing: 2, marginTop: 20, fontVariant: ['tabular-nums'] },
  listenCopy: { color: '#8392a5', fontSize: 12, marginTop: 8 },
  primaryButton: { minHeight: 51, borderRadius: 13, backgroundColor: '#9de5d2', alignItems: 'center', justifyContent: 'center', shadowColor: '#9de5d2', shadowOpacity: .16, shadowRadius: 16 },
  primaryButtonText: { color: '#0a1718', fontSize: 15, fontWeight: '700' },
  secondaryButton: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#9de5d2', shadowOpacity: 0 },
  secondaryButtonText: { color: '#9de5d2' },
  stopButton: { minHeight: 47, marginTop: 10, borderRadius: 13, borderWidth: 1, borderColor: 'rgba(158,189,210,.13)', backgroundColor: 'rgba(255,255,255,.035)', alignItems: 'center', justifyContent: 'center' },
  stopText: { color: '#b8c7d1', fontSize: 13 },
  pressed: { opacity: .72, transform: [{ scale: .99 }] },
  permissionNote: { color: '#8392a5', fontSize: 11, lineHeight: 17, marginTop: 14 },
  insight: { flexDirection: 'row', alignItems: 'center', gap: 12, borderLeftWidth: 2, borderLeftColor: '#efb66e', backgroundColor: 'rgba(239,182,110,.045)', paddingVertical: 13, paddingHorizontal: 14, marginTop: 14 },
  insightIcon: { color: '#efb66e', fontSize: 17 },
  insightTitle: { color: '#efb66e', fontSize: 12, fontWeight: '600' },
  insightCopy: { color: '#8392a5', fontSize: 11, marginTop: 3 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 38 },
  sectionTitle: { color: '#eef5f4', fontSize: 19, fontWeight: '700' },
  link: { color: '#9de5d2', fontSize: 12, marginTop: 6 },
  historyCount: { color: '#8392a5', fontSize: 11, marginTop: 8 },
  timelineCard: { marginTop: 15, minHeight: 211, padding: 17, borderWidth: 1, borderColor: 'rgba(158,189,210,.13)', backgroundColor: '#101c2c', borderRadius: 24 },
  empty: { minHeight: 175, alignItems: 'center', justifyContent: 'center', gap: 8 },
  emptyOrbit: { color: '#9de5d2', fontSize: 32 },
  emptyTitle: { color: '#b8c7d1', fontSize: 12 },
  emptyCopy: { color: '#8392a5', fontSize: 11 },
  scale: { flexDirection: 'row', justifyContent: 'space-between' },
  scaleText: { color: '#8392a5', fontSize: 10 },
  rail: { height: 79, marginTop: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(157,229,210,.2)', backgroundColor: 'rgba(157,229,210,.025)' },
  eventDot: { position: 'absolute', bottom: -4, width: 8, borderRadius: 5, backgroundColor: '#9de5d2' },
  eventSpeech: { backgroundColor: '#efb66e' },
  legend: { flexDirection: 'row', gap: 17, marginTop: 13 },
  legendText: { color: '#8392a5', fontSize: 10 },
  aqua: { color: '#9de5d2' },
  amber: { color: '#efb66e' },
  eventRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11, borderTopWidth: 1, borderTopColor: 'rgba(158,189,210,.13)' },
  eventLabel: { color: '#b8c7d1', fontSize: 12 },
  eventLabelSpeech: { color: '#efb66e' },
  eventMeta: { color: '#8392a5', fontSize: 10 },
  noHistory: { color: '#8392a5', fontSize: 12, marginTop: 19 },
  historyCard: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(158,189,210,.13)', backgroundColor: '#101c2c', borderRadius: 17, padding: 15, marginTop: 9, gap: 10 },
  historyDate: { color: '#b8c7d1', fontSize: 12 },
  historyWeek: { color: '#8392a5', fontSize: 10, marginTop: 4 },
  metric: { borderLeftWidth: 1, borderLeftColor: 'rgba(158,189,210,.13)', paddingLeft: 10, minWidth: 73 },
  metricValue: { color: '#eef5f4', fontSize: 14, fontVariant: ['tabular-nums'] },
  metricLabel: { color: '#8392a5', fontSize: 10, marginTop: 3 },
  arrow: { color: '#8392a5', fontSize: 20, marginLeft: 'auto' },
  footer: { color: '#546376', fontSize: 10, textAlign: 'center', marginTop: 43 },
});
