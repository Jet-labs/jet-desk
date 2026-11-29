import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Activity, Cpu, Globe, Monitor, Server, Timer, Wifi } from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { connectionManager } from '../../src/network/ConnectionManager';
import { MSG } from '../../src/network/protocol';
import { Theme } from '../../src/constants/theme';
import { StatusPill } from '../../src/components/ui/primitives';

interface TelemetryData {
  cpu: number;
  cores?: number;
  ram: { used: number; total: number; percent: number };
  gpu: { name: string; usage?: number };
  network: { name: string; ip: string; mac?: string };
  hostname?: string;
  platform?: string;
  uptime?: number;
  daemonUptime?: number;
}

function fmtUptime(seconds?: number) {
  if (!seconds) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function MetricCard({
  icon: Icon, title, value, percent, sub, extra,
}: { icon: any; title: string; value: string; percent?: number; sub?: string; extra?: string }) {
  const p = typeof percent === 'number' ? Math.max(0, Math.min(100, percent)) : null;
  const color = p == null ? Theme.colors.accent : p >= 90 ? Theme.colors.error : p >= 70 ? Theme.colors.warning : Theme.colors.accent;
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Icon size={16} color={Theme.colors.textTertiary} />
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      <Text style={styles.metricValue}>{value}</Text>
      {p != null && (
        <View style={styles.barBg}>
          <View style={[styles.barFill, { width: `${p}%`, backgroundColor: color }]} />
        </View>
      )}
      {sub ? <Text style={styles.metricSub} numberOfLines={2}>{sub}</Text> : null}
      {extra ? <Text style={styles.metricExtra} numberOfLines={1}>{extra}</Text> : null}
    </View>
  );
}

export default function TelemetryScreen() {
  const { status, sendEvent } = useConnectivity();
  const [data, setData] = useState<TelemetryData | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  useEffect(() => {
    const unsub = connectionManager.on(MSG.TELEMETRY_DATA, (msg: any) => {
      setData(msg.payload);
      setUpdatedAt(Date.now());
    });
    return unsub;
  }, []);

  useFocusEffect(useCallback(() => {
    if (status !== 'connected') return;
    sendEvent(MSG.TELEMETRY_START, {});
    return () => sendEvent(MSG.TELEMETRY_STOP, {});
  }, [status, sendEvent]));

  const gb = (bytes?: number) => (bytes ? bytes / 1e9 : 0);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View style={styles.headerIcon}><Activity size={20} color={Theme.colors.accent} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>SYSTEM MONITOR</Text>
          <Text style={styles.title}>{data?.hostname || 'Live metrics'}</Text>
          <Text style={styles.subtitle}>{data?.platform || 'CPU, memory, GPU and network'}</Text>
        </View>
        <StatusPill
          label={updatedAt ? 'live' : 'waiting'}
          color={updatedAt ? Theme.colors.success : Theme.colors.warning}
        />
      </View>

      <View style={styles.grid}>
        <MetricCard
          icon={Cpu}
          title="CPU"
          value={`${data?.cpu ?? '—'}%`}
          percent={data?.cpu}
          sub={data?.cores ? `${data.cores} logical cores` : 'Waiting for sample'}
        />
        <MetricCard
          icon={Server}
          title="Memory"
          value={`${data?.ram?.percent ?? '—'}%`}
          percent={data?.ram?.percent}
          sub={data ? `${gb(data.ram.used).toFixed(1)} / ${gb(data.ram.total).toFixed(1)} GB` : '— / — GB'}
        />
        <MetricCard
          icon={Monitor}
          title="GPU"
          value={data?.gpu?.name || '—'}
          sub={data?.gpu?.usage != null ? `${data.gpu.usage}% utilisation` : 'Name cached on the PC'}
        />
        <MetricCard
          icon={Globe}
          title="Network"
          value={data?.network?.ip || '—'}
          sub={data?.network?.name || '—'}
          extra={data?.network?.mac}
        />
        <MetricCard
          icon={Timer}
          title="PC uptime"
          value={fmtUptime(data?.uptime)}
          sub={`Daemon ${fmtUptime(data?.daemonUptime)}`}
        />
        <MetricCard
          icon={Wifi}
          title="Transport"
          value={status === 'connected' ? 'TLS' : 'offline'}
          sub={updatedAt ? `Last sample ${new Date(updatedAt).toLocaleTimeString()}` : 'No telemetry yet'}
        />
      </View>

      <Text style={styles.note}>
        Metrics are sampled on the PC and streamed over the same TLS session. Leave this screen to stop polling.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  content: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxl },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: Theme.spacing.sm, marginBottom: Theme.spacing.md },
  headerIcon: {
    width: 44, height: 44, borderRadius: Theme.radius.lg, backgroundColor: Theme.colors.accentDim,
    borderWidth: 1, borderColor: Theme.colors.accentBorder, alignItems: 'center', justifyContent: 'center',
  },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  title: { color: Theme.colors.textPrimary, fontSize: 21, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.4, marginTop: 1 },
  subtitle: { color: Theme.colors.textTertiary, fontSize: 11, marginTop: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Theme.spacing.sm },
  card: {
    flexGrow: 1, flexBasis: '47%', minWidth: 150, backgroundColor: Theme.colors.surface,
    borderWidth: 1, borderColor: Theme.colors.border, borderRadius: Theme.radius.lg, padding: Theme.spacing.md,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  cardTitle: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.2, textTransform: 'uppercase' },
  metricValue: { color: Theme.colors.textPrimary, fontSize: 22, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.5 },
  barBg: { height: 5, backgroundColor: Theme.colors.surfaceElevated, borderRadius: Theme.radius.full, overflow: 'hidden', marginTop: 8 },
  barFill: { height: '100%', borderRadius: Theme.radius.full },
  metricSub: { color: Theme.colors.textTertiary, fontSize: 11, marginTop: 6, lineHeight: 15 },
  metricExtra: { color: Theme.colors.textDisabled, fontSize: 10, marginTop: 3, fontFamily: 'monospace' },
  note: { color: Theme.colors.textDisabled, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: Theme.spacing.lg },
});
