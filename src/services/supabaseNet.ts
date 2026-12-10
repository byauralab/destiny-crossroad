/**
 * 命运十字街 · Supabase Free 实时联机与持久化适配器
 * -------------------------------------------------------------------
 * 1. 实时位置 / 挥手 / 聊天：走 Supabase Realtime Broadcast（纯内存广播，不写数据库）
 * 2. 在线状态 / 掉线清理：走 Supabase Realtime Presence（关页面自动从街区消失）
 * 3. 共创城市地块：走 Supabase Postgres `city_plots` 表（刷新/换设备永久保留）
 * 4. 免费层防超额：支持静止 0 发包 + 移动节流，200 人同时在线免绑卡 $0/月
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL = (import.meta as any).env?.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '';

let sharedClient: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!sharedClient) {
    sharedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      realtime: { params: { eventsPerSecond: 8 } },
    });
  }
  return sharedClient;
}

export function createSupabaseRoomAdapter(
  roomName: string,
  selfId: string,
  onPeersChange: (peers: Record<string, any>) => void,
  onEvent?: (msg: { type: string; id: string; payload?: any }) => void
) {
  const client = getSupabaseClient()!;
  const peers: Record<string, any> = {};
  let closed = false;

  const notify = () => onPeersChange({ ...peers });

  // 通过 Supabase HTTP 响应头 Date 校准全服权威 UTC 时间（防本地系统时钟不准或篡改）
  const syncServerClock = async () => {
    try {
      const t0 = Date.now();
      const res = await fetch(`${SUPABASE_URL}/rest/v1/`, {
        method: 'HEAD',
        headers: { apikey: SUPABASE_ANON_KEY },
      });
      const t1 = Date.now();
      const dateStr = res.headers.get('date');
      if (dateStr) {
        const serverMs = Date.parse(dateStr);
        if (!Number.isNaN(serverMs)) {
          // Date 头精确到秒，加上半程 RTT 与 500ms 均值补偿
          const estimatedNow = serverMs + 500 + Math.round((t1 - t0) / 2);
          onEvent?.({ type: 'CLOCK_SYNC', id: '__supabase__', payload: { serverNow: estimatedNow } });
        }
      }
    } catch {
      // 网络受限时退回本机 UTC 时间
    }
  };

  // 拉取该街区房间的共创地块快照
  const fetchPlotsSnapshot = async () => {
    try {
      const { data, error } = await client
        .from('city_plots')
        .select('plot_id, data_json')
        .eq('room_name', roomName);
      if (!error && data && data.length > 0) {
        const plots: Record<string, any> = {};
        data.forEach((row: any) => {
          plots[row.plot_id] = row.data_json;
        });
        onEvent?.({ type: 'PLOTS_SNAPSHOT', id: '__supabase__', payload: { plots } });
      }
    } catch {
      // 表未初始化时静默忽略，不影响实时联机
    }
  };

  const channel = client.channel(`dc_room_${roomName}`, {
    config: {
      broadcast: { self: false },
      presence: { key: selfId },
    },
  });

  channel
    .on('broadcast', { event: 'state' }, ({ payload }: any) => {
      if (!payload || payload.id === selfId) return;
      peers[payload.id] = { ...payload.data, id: payload.id, lastSeen: Date.now() };
      notify();
    })
    .on('broadcast', { event: 'game_event' }, ({ payload }: any) => {
      if (!payload || payload.id === selfId) return;
      onEvent?.({ type: payload.type, id: payload.id, payload: payload.payload });
    })
    .on('presence', { event: 'leave' }, ({ key }: any) => {
      if (key && peers[key]) {
        delete peers[key];
        notify();
      }
    })
    .subscribe(async (status: string) => {
      if (status === 'SUBSCRIBED' && !closed) {
        await channel.track({ online_at: Date.now() });
        syncServerClock();
        fetchPlotsSnapshot();
      }
    });

  // 兜底清理：超过 12 秒无更新且已离线的幽灵节点
  const pruneTimer = setInterval(() => {
    const now = Date.now();
    let changed = false;
    Object.keys(peers).forEach((id) => {
      if (now - peers[id].lastSeen > 12000) {
        delete peers[id];
        changed = true;
      }
    });
    if (changed) notify();
  }, 4000);

  return {
    mode: 'supabase-realtime',
    sendState(data: any) {
      if (closed) return;
      channel.send({ type: 'broadcast', event: 'state', payload: { id: selfId, data } });
    },
    sendEvent(type: string, payload: any) {
      if (closed) return;
      if (type === 'SYNC_REQ') {
        syncServerClock();
        fetchPlotsSnapshot();
        return;
      }
      if (type === 'PLOT_UPDATE' && payload?.plotId && payload?.data) {
        // 异步持久化到 Supabase Postgres
        client
          .from('city_plots')
          .upsert(
            {
              room_name: roomName,
              plot_id: String(payload.plotId).slice(0, 32),
              data_json: payload.data,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'room_name,plot_id' }
          )
          .then(() => {});
      }
      channel.send({ type: 'broadcast', event: 'game_event', payload: { type, id: selfId, payload } });
    },
    disconnect() {
      closed = true;
      clearInterval(pruneTimer);
      client.removeChannel(channel);
    },
  };
}
