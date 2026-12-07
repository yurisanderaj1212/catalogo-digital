'use client';

import { useEffect, useState, useCallback } from 'react';
import { supabase, Tienda } from '@/lib/supabase';
import { CheckCircle, XCircle, Clock, TrendingUp, Send, Filter, Trash2, Search, AlertTriangle, RefreshCw, AlertCircle } from 'lucide-react';

type TabType = 'envios' | 'precios' | 'borrar' | 'republicar' | 'fallos';

const BOT_URL = process.env.NEXT_PUBLIC_BOT_SERVICE_URL ?? '';
const BOT_SECRET = process.env.NEXT_PUBLIC_BOT_SERVICE_SECRET ?? '';

// ── Tipos para el tab de fallos ──────────────────────────────
interface FalloReal {
  producto_id: string;
  producto_nombre: string;
  tienda_id: string;
  tienda_nombre: string;
  grupos_fallidos: string[]; // lista de grupo_jid que fallaron
  error_tipo: 'media' | 'conexion' | 'expirado' | 'otro';
  error_msg: string;
  ultima_fecha: string;
  // clave única para el checkbox: producto_id + tienda_id
  key: string;
}

// Grupo 2 agrupado por producto+tienda (igual que fallos reales)
interface AdvertenciaAgrupada {
  producto_id: string;
  producto_nombre: string;
  tienda_id: string;
  tienda_nombre: string;
  grupos_con_advertencia: string[];
  error_msg: string; // el más representativo del grupo
  ultima_fecha: string;
  key: string;
}

// Clasifica el error_msg en categorías legibles
function clasificarError(msg: string): FalloReal['error_tipo'] {
  const m = (msg ?? '').toLowerCase();
  if (m.includes('media') || m.includes('upload') || m.includes('imagen') || m.includes('image')) return 'media';
  if (m.includes('connection') || m.includes('stream') || m.includes('socket') || m.includes('econnreset') || m.includes('timed out') || m.includes('timeout')) return 'conexion';
  if (m.includes('ciclo expirado') || m.includes('ciclo anterior')) return 'expirado';
  return 'otro';
}

const errorTipoLabel: Record<FalloReal['error_tipo'], string> = {
  media: '🖼️ Error de imagen',
  conexion: '🔌 Error de conexión',
  expirado: '⏱️ Ciclo expirado',
  otro: '⚠️ Error desconocido',
};

const errorTipoCls: Record<FalloReal['error_tipo'], string> = {
  media: 'bg-purple-50 text-purple-700 border-purple-200',
  conexion: 'bg-orange-50 text-orange-700 border-orange-200',
  expirado: 'bg-gray-50 text-gray-600 border-gray-200',
  otro: 'bg-red-50 text-red-700 border-red-200',
};

export default function HistorialPage() {
  const [tab, setTab] = useState<TabType>('envios');
  const [tiendas, setTiendas] = useState<Tienda[]>([]);
  const [filtroTienda, setFiltroTienda] = useState('');
  const [envios, setEnvios] = useState<any[]>([]);
  const [precios, setPrecios] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [pagina, setPagina] = useState(0);
  const POR_PAGINA = 20;

  // ── Estado de borrado selectivo ──
  const [borrables, setBorrables] = useState<any[]>([]);
  const [loadingBorrables, setLoadingBorrables] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [filtroTiendaBorrar, setFiltroTiendaBorrar] = useState('');
  const [seleccionados, setSeleccionados] = useState<Set<string>>(new Set());
  const [borrando, setBorrando] = useState(false);
  const [mensajeOp, setMensajeOp] = useState('');

  // ── Estado de republicar ──
  const [republicables, setRepublicables] = useState<any[]>([]);
  const [loadingRepublicables, setLoadingRepublicables] = useState(false);
  const [busquedaRep, setBusquedaRep] = useState('');
  const [filtroTiendaRep, setFiltroTiendaRep] = useState('');
  const [seleccionadosRep, setSeleccionadosRep] = useState<Set<string>>(new Set());
  const [republicando, setRepublicando] = useState(false);

  // ── Estado de fallos del ciclo ──
  const [fallosReales, setFallosReales] = useState<FalloReal[]>([]);
  const [advertenciasAgrupadas, setAdvertenciasAgrupadas] = useState<AdvertenciaAgrupada[]>([]);
  const [loadingFallos, setLoadingFallos] = useState(false);
  const [seleccionadosFallos, setSeleccionadosFallos] = useState<Set<string>>(new Set());
  const [republicandoFallos, setRepublicandoFallos] = useState(false);
  const [seleccionadosAdvertencia, setSeleccionadosAdvertencia] = useState<Set<string>>(new Set());
  const [republicandoAdvertencia, setRepublicandoAdvertencia] = useState(false);
  const [filtroTiendaFallos, setFiltroTiendaFallos] = useState('');
  const [contadorFallos, setContadorFallos] = useState(0);

  useEffect(() => {
    supabase.from('tiendas').select('*').eq('activa', true).order('nombre').then(({ data }) => setTiendas(data || []));
    // Cargar conteo de fallos al montar para el badge
    fetchContadorFallos();
  }, []);

  useEffect(() => {
    if (tab !== 'borrar' && tab !== 'republicar' && tab !== 'fallos') fetchData();
  }, [tab, filtroTienda, pagina]);

  useEffect(() => {
    if (tab === 'borrar') fetchBorrables();
  }, [tab, filtroTiendaBorrar]);

  useEffect(() => {
    if (tab === 'republicar') fetchRepublicables();
  }, [tab, filtroTiendaRep]);

  useEffect(() => {
    if (tab === 'fallos') fetchFallos();
  }, [tab, filtroTiendaFallos]);

  // Cuenta solo los fallidos reales para el badge del tab
  const fetchContadorFallos = async () => {
    try {
      const hace20h = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString();
      const { data: fallidos } = await supabase
        .from('mensajes_log')
        .select('id, producto_id, grupo_jid, created_at')
        .eq('estado', 'fallido')
        .gte('created_at', hace20h)
        .not('producto_id', 'is', null);

      if (!fallidos?.length) { setContadorFallos(0); return; }

      // Excluir los que tienen un enviado posterior para mismo producto+grupo
      const { data: enviados } = await supabase
        .from('mensajes_log')
        .select('producto_id, grupo_jid')
        .eq('estado', 'enviado')
        .gte('created_at', hace20h)
        .not('producto_id', 'is', null);

      const enviadosSet = new Set((enviados || []).map((e: any) => `${e.producto_id}:${e.grupo_jid}`));
      const fallidosReales = fallidos.filter((f: any) => !enviadosSet.has(`${f.producto_id}:${f.grupo_jid}`));

      // Contar productos únicos (no filas individuales)
      const productosUnicos = new Set(fallidosReales.map((f: any) => `${f.producto_id}:${'tienda'}`));
      setContadorFallos(productosUnicos.size);
    } catch { setContadorFallos(0); }
  };

  const fetchFallos = async () => {
    setLoadingFallos(true);
    setSeleccionadosFallos(new Set());
    setSeleccionadosAdvertencia(new Set());
    try {
      const hace20h = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString();

      // ── Grupo 1: Fallidos reales ─────────────────────────
      const { data: fallidos } = await supabase
        .from('mensajes_log')
        .select('id, producto_id, grupo_jid, tienda_id, error_msg, created_at, productos(nombre), tiendas(nombre)')
        .eq('estado', 'fallido')
        .gte('created_at', hace20h)
        .not('producto_id', 'is', null)
        .order('created_at', { ascending: false });

      // Traer todos los enviados de las últimas 20h para cruzar
      const { data: enviados } = await supabase
        .from('mensajes_log')
        .select('producto_id, grupo_jid, created_at')
        .eq('estado', 'enviado')
        .gte('created_at', hace20h)
        .not('producto_id', 'is', null);

      // Set de producto+grupo que SÍ se enviaron exitosamente
      const enviadosSet = new Set((enviados || []).map((e: any) => `${e.producto_id}:${e.grupo_jid}`));

      // Filtrar los fallidos que NO tienen un enviado posterior
      const fallidosRealesBrutos = (fallidos || []).filter(
        (f: any) => !enviadosSet.has(`${f.producto_id}:${f.grupo_jid}`)
      );

      // Filtrar por tienda si aplica
      const fallidosFiltrados = filtroTiendaFallos
        ? fallidosRealesBrutos.filter((f: any) => f.tienda_id === filtroTiendaFallos)
        : fallidosRealesBrutos;

      // Agrupar por producto+tienda
      const mapaFallos = new Map<string, FalloReal>();
      for (const f of fallidosFiltrados as any[]) {
        const clave = `${f.producto_id}:${f.tienda_id}`;
        if (!mapaFallos.has(clave)) {
          mapaFallos.set(clave, {
            producto_id: f.producto_id,
            producto_nombre: f.productos?.nombre ?? '—',
            tienda_id: f.tienda_id,
            tienda_nombre: f.tiendas?.nombre ?? '—',
            grupos_fallidos: [],
            error_tipo: clasificarError(f.error_msg),
            error_msg: f.error_msg ?? '',
            ultima_fecha: f.created_at,
            key: clave,
          });
        }
        mapaFallos.get(clave)!.grupos_fallidos.push(f.grupo_jid);
      }
      // Deduplicar grupos_fallidos — el mismo grupo puede aparecer múltiples veces
      // si el producto falló en varios ciclos distintos
      for (const fallo of mapaFallos.values()) {
        fallo.grupos_fallidos = [...new Set(fallo.grupos_fallidos)];
      }
      const listaFallos = Array.from(mapaFallos.values()).sort((a, b) =>
        a.tienda_nombre.localeCompare(b.tienda_nombre) || a.producto_nombre.localeCompare(b.producto_nombre)
      );
      setFallosReales(listaFallos);
      setContadorFallos(listaFallos.length);

      // Auto-seleccionar todos al cargar
      setSeleccionadosFallos(new Set(listaFallos.map(f => f.key)));

      // ── Grupo 2: Enviados con advertencia — agrupados por producto+tienda ──
      const { data: conAdvertencia } = await supabase
        .from('mensajes_log')
        .select('id, producto_id, grupo_jid, tienda_id, error_msg, enviado_at, productos(nombre), tiendas(nombre)')
        .eq('estado', 'enviado')
        .not('error_msg', 'is', null)
        .gte('created_at', hace20h)
        .not('producto_id', 'is', null)
        .order('enviado_at', { ascending: false });

      const advertenciaFiltrada = filtroTiendaFallos
        ? (conAdvertencia || []).filter((e: any) => e.tienda_id === filtroTiendaFallos)
        : (conAdvertencia || []);

      // Agrupar por producto+tienda igual que los fallidos
      const mapaAdv = new Map<string, AdvertenciaAgrupada>();
      for (const e of advertenciaFiltrada as any[]) {
        const clave = `adv:${e.producto_id}:${e.tienda_id}`;
        if (!mapaAdv.has(clave)) {
          mapaAdv.set(clave, {
            producto_id: e.producto_id,
            producto_nombre: e.productos?.nombre ?? '—',
            tienda_id: e.tienda_id,
            tienda_nombre: e.tiendas?.nombre ?? '—',
            grupos_con_advertencia: [],
            error_msg: e.error_msg ?? '',
            ultima_fecha: e.enviado_at ?? '',
            key: clave,
          });
        }
        mapaAdv.get(clave)!.grupos_con_advertencia.push(e.grupo_jid);
      }
      // Deduplicar grupos_con_advertencia igual que grupos_fallidos
      for (const adv of mapaAdv.values()) {
        adv.grupos_con_advertencia = [...new Set(adv.grupos_con_advertencia)];
      }
      const listaAdv = Array.from(mapaAdv.values()).sort((a, b) =>
        a.tienda_nombre.localeCompare(b.tienda_nombre) || a.producto_nombre.localeCompare(b.producto_nombre)
      );
      setAdvertenciasAgrupadas(listaAdv);
    } catch (err) {
      console.error('Error cargando fallos:', err);
    } finally {
      setLoadingFallos(false);
    }
  };

  const toggleFallo = (key: string) => {
    setSeleccionadosFallos(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const toggleTodosFallos = () => {
    if (seleccionadosFallos.size === fallosReales.length) {
      setSeleccionadosFallos(new Set());
    } else {
      setSeleccionadosFallos(new Set(fallosReales.map(f => f.key)));
    }
  };

  const toggleAdvertencia = (key: string) => {
    setSeleccionadosAdvertencia(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const toggleTodasAdvertencias = () => {
    if (seleccionadosAdvertencia.size === advertenciasAgrupadas.length) {
      setSeleccionadosAdvertencia(new Set());
    } else {
      setSeleccionadosAdvertencia(new Set(advertenciasAgrupadas.map(a => a.key)));
    }
  };

  // Helper reutilizable: dada una lista de {tienda_id, producto_id, grupoJids?}, llama al bot
  const republicarLista = async (
    items: { tienda_id: string; producto_id: string; grupoJids?: string[] }[],
    setRepublicando: (v: boolean) => void,
  ) => {
    // Agrupar por tienda + conjunto de grupos (misma tienda + mismos grupos → una sola llamada)
    // Clave: tiendaId + JSON.stringify(grupoJids ordenados)
    const mapaLlamadas = new Map<string, {
      tiendaId: string;
      productoIds: string[];
      grupoJids?: string[];
    }>();

    for (const item of items) {
      const gruposKey = item.grupoJids
        ? [...item.grupoJids].sort().join(',')
        : '__todos__';
      const clave = `${item.tienda_id}::${gruposKey}`;

      if (!mapaLlamadas.has(clave)) {
        mapaLlamadas.set(clave, {
          tiendaId: item.tienda_id,
          productoIds: [],
          grupoJids: item.grupoJids,
        });
      }
      mapaLlamadas.get(clave)!.productoIds.push(item.producto_id);
    }

    setRepublicando(true);
    try {
      // Lanzar todas las llamadas en paralelo
      const llamadas = Array.from(mapaLlamadas.values()).map(async (llamada) => {
        const body: Record<string, unknown> = { productoIds: llamada.productoIds };
        if (llamada.grupoJids && llamada.grupoJids.length > 0) {
          body.grupoJids = llamada.grupoJids;
        }
        const res = await fetch(`${BOT_URL}/api/republicar/${llamada.tiendaId}`, {
          method: 'POST',
          headers: { 'x-bot-secret': BOT_SECRET, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Error en el bot');
        return data.productos ?? 0;
      });

      const resultados = await Promise.all(llamadas);
      const totalProductos = resultados.reduce((a, b) => a + b, 0);
      setMensajeOp(`✅ ${totalProductos} producto(s) encolados para republicar`);
      setTimeout(() => setMensajeOp(''), 5000);
    } catch (err: any) {
      setMensajeOp(`Error: ${err.message}`);
      setTimeout(() => setMensajeOp(''), 4000);
    } finally {
      setRepublicando(false);
    }
  };

  const ejecutarRepublicarFallos = async () => {
    if (seleccionadosFallos.size === 0) return;
    // Pasar grupos_fallidos para que el bot solo publique en los grupos que fallaron
    const items = fallosReales
      .filter(f => seleccionadosFallos.has(f.key))
      .map(f => ({
        tienda_id: f.tienda_id,
        producto_id: f.producto_id,
        grupoJids: f.grupos_fallidos,
      }));
    await republicarLista(items, setRepublicandoFallos);
    setSeleccionadosFallos(new Set());
    setContadorFallos(prev => Math.max(0, prev - items.length));
  };

  const ejecutarRepublicarAdvertencias = async () => {
    if (seleccionadosAdvertencia.size === 0) return;
    // Para advertencias también pasamos los grupos específicos con advertencia
    const items = advertenciasAgrupadas
      .filter(a => seleccionadosAdvertencia.has(a.key))
      .map(a => ({
        tienda_id: a.tienda_id,
        producto_id: a.producto_id,
        grupoJids: a.grupos_con_advertencia,
      }));
    await republicarLista(items, setRepublicandoAdvertencia);
    setSeleccionadosAdvertencia(new Set());
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      if (tab === 'envios') {
        let query = supabase
          .from('mensajes_log')
          .select('id, tienda_id, grupo_jid, estado, error_msg, created_at, enviado_at, tiendas(nombre), productos(nombre)')
          .order('created_at', { ascending: false })
          .range(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA - 1);
        if (filtroTienda) query = query.eq('tienda_id', filtroTienda);
        const { data } = await query;
        setEnvios((data || []).map((r: any) => ({ ...r, tienda_nombre: r.tiendas?.nombre, producto_nombre: r.productos?.nombre })));
      } else if (tab === 'precios') {
        let query = supabase
          .from('price_change_log')
          .select('*, productos(nombre, tienda_id)')
          .order('created_at', { ascending: false })
          .range(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA - 1);
        const { data } = await query;
        setPrecios((data || []).map((r: any) => ({ ...r, producto_nombre: r.productos?.nombre })));
      }
    } catch (err) {
      console.error('Error:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchBorrables = useCallback(async () => {
    setLoadingBorrables(true);
    setSeleccionados(new Set());
    try {
      const hace55h = new Date(Date.now() - 55 * 60 * 60 * 1000).toISOString();
      let query = supabase
        .from('mensajes_log')
        .select('id, tienda_id, grupo_jid, estado, error_msg, wa_message_key, enviado_at, tiendas(nombre), productos(nombre)')
        .eq('estado', 'enviado')
        .not('wa_message_key', 'is', null)
        .gte('enviado_at', hace55h)
        .order('enviado_at', { ascending: false });
      if (filtroTiendaBorrar) query = query.eq('tienda_id', filtroTiendaBorrar);
      const { data } = await query;
      setBorrables((data || []).map((r: any) => ({
        ...r,
        tienda_nombre: r.tiendas?.nombre ?? '—',
        producto_nombre: r.productos?.nombre ?? '(bienvenida)',
      })));
    } catch (err) {
      console.error('Error:', err);
    } finally {
      setLoadingBorrables(false);
    }
  }, [filtroTiendaBorrar]);

  const borrablesFiltrados = borrables.filter((b) =>
    busqueda === '' || b.producto_nombre.toLowerCase().includes(busqueda.toLowerCase())
  );

  const fetchRepublicables = useCallback(async () => {
    setLoadingRepublicables(true);
    setSeleccionadosRep(new Set());
    try {
      let query = supabase
        .from('productos_tiendas')
        .select('*, tiendas(id, nombre), productos(id, nombre, disponible)');
      if (filtroTiendaRep) query = query.eq('tienda_id', filtroTiendaRep);
      const { data } = await query;
      const lista = (data || [])
        .map((r: any) => ({
          id: `${r.producto_id}_${r.tienda_id}`,
          producto_id: r.producto_id,
          tienda_id: r.tienda_id,
          producto_nombre: r.productos?.nombre ?? '—',
          tienda_nombre: r.tiendas?.nombre ?? '—',
          disponible: r.productos?.disponible,
        }))
        .sort((a: any, b: any) => a.producto_nombre.localeCompare(b.producto_nombre));
      setRepublicables(lista);
    } catch (err) {
      console.error('Error:', err);
    } finally {
      setLoadingRepublicables(false);
    }
  }, [filtroTiendaRep]);

  const republicablesFiltrados = republicables.filter((r) =>
    busquedaRep === '' || r.producto_nombre.toLowerCase().includes(busquedaRep.toLowerCase())
  );

  const toggleSeleccionRep = (id: string) => {
    setSeleccionadosRep((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleTodosRep = () => {
    if (seleccionadosRep.size === republicablesFiltrados.length) {
      setSeleccionadosRep(new Set());
    } else {
      setSeleccionadosRep(new Set(republicablesFiltrados.map((r) => r.id)));
    }
  };

  const ejecutarRepublicar = async () => {
    if (seleccionadosRep.size === 0) return;
    const porTienda = new Map<string, Set<string>>();
    for (const id of seleccionadosRep) {
      const item = republicables.find((r) => r.id === id);
      if (!item) continue;
      if (!porTienda.has(item.tienda_id)) porTienda.set(item.tienda_id, new Set());
      porTienda.get(item.tienda_id)!.add(item.producto_id);
    }
    setRepublicando(true);
    try {
      let totalProductos = 0;
      let totalGrupos = 0;
      for (const [tiendaId, productoIds] of porTienda) {
        const res = await fetch(`${BOT_URL}/api/republicar/${tiendaId}`, {
          method: 'POST',
          headers: { 'x-bot-secret': BOT_SECRET, 'Content-Type': 'application/json' },
          body: JSON.stringify({ productoIds: Array.from(productoIds) }),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Error en el bot');
        totalProductos += data.productos ?? 0;
        totalGrupos = Math.max(totalGrupos, data.grupos ?? 0);
      }
      setMensajeOp(`✅ ${totalProductos} producto(s) encolados en ${totalGrupos} grupo(s)`);
      setSeleccionadosRep(new Set());
      setTimeout(() => setMensajeOp(''), 5000);
    } catch (err: any) {
      setMensajeOp(`Error: ${err.message}`);
      setTimeout(() => setMensajeOp(''), 4000);
    } finally {
      setRepublicando(false);
    }
  };

  const toggleSeleccion = (id: string) => {
    setSeleccionados((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleTodos = () => {
    if (seleccionados.size === borrablesFiltrados.length) {
      setSeleccionados(new Set());
    } else {
      setSeleccionados(new Set(borrablesFiltrados.map((b) => b.id)));
    }
  };

  const ejecutarBorradoSelectivo = async () => {
    if (seleccionados.size === 0) return;
    const porTienda = new Map<string, string[]>();
    for (const id of seleccionados) {
      const msg = borrables.find((b) => b.id === id);
      if (!msg) continue;
      if (!porTienda.has(msg.tienda_id)) porTienda.set(msg.tienda_id, []);
      porTienda.get(msg.tienda_id)!.push(id);
    }
    setBorrando(true);
    try {
      for (const [tiendaId, logIds] of porTienda) {
        const res = await fetch(`${BOT_URL}/api/borrar-seleccionados/${tiendaId}`, {
          method: 'POST',
          headers: { 'x-bot-secret': BOT_SECRET, 'Content-Type': 'application/json' },
          body: JSON.stringify({ logIds }),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || 'Error en el bot');
      }
      setMensajeOp(`Borrando ${seleccionados.size} mensaje(s) en background...`);
      setTimeout(() => { setMensajeOp(''); fetchBorrables(); }, 4000);
    } catch (err: any) {
      setMensajeOp(`Error: ${err.message}`);
      setTimeout(() => setMensajeOp(''), 4000);
    } finally {
      setBorrando(false);
    }
  };

  const estadoIcon = (estado: string) => {
    if (estado === 'enviado' || estado === 'aprobado') return <CheckCircle className="w-4 h-4 text-green-500" />;
    if (estado === 'fallido' || estado === 'rechazado') return <XCircle className="w-4 h-4 text-red-500" />;
    return <Clock className="w-4 h-4 text-yellow-500" />;
  };

  const formatFecha = (f: string) => new Date(f).toLocaleString('es-CU', {
    timeZone: 'America/Havana',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="space-y-4">
      {/* Toast */}
      {mensajeOp && (
        <div className="fixed top-20 right-4 z-50 bg-gray-900 text-white text-sm px-4 py-2 rounded-lg shadow-lg">{mensajeOp}</div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 flex-wrap">
        <button onClick={() => { setTab('envios'); setPagina(0); }}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'envios' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
          <Send className="w-3.5 h-3.5" /> Envíos WA
        </button>

        {/* Tab fallos — con badge si hay fallidos */}
        <button onClick={() => setTab('fallos')}
          className={`relative flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'fallos' ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
          <AlertTriangle className="w-3.5 h-3.5" /> Fallos del ciclo
          {contadorFallos > 0 && (
            <span className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center ${tab === 'fallos' ? 'bg-white text-red-600' : 'bg-red-500 text-white'}`}>
              {contadorFallos}
            </span>
          )}
        </button>

        <button onClick={() => { setTab('precios'); setPagina(0); }}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'precios' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
          <TrendingUp className="w-3.5 h-3.5" /> Cambios de precio
        </button>
        <button onClick={() => setTab('borrar')}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'borrar' ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
          <Trash2 className="w-3.5 h-3.5" /> Borrado selectivo
        </button>
        <button onClick={() => setTab('republicar')}
          className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'republicar' ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
          <RefreshCw className="w-3.5 h-3.5" /> Republicar
        </button>
      </div>

      {/* ── TAB: FALLOS DEL CICLO ── */}
      {tab === 'fallos' && (
        <div className="space-y-5">
          {/* Cabecera informativa */}
          <div className="flex gap-3 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-500" />
            <div>
              <p className="font-semibold mb-1">Fallos del último ciclo (últimas 15 horas)</p>
              <p className="text-xs leading-relaxed text-red-700">
                Solo muestra productos que <strong>no se publicaron</strong> en al menos un grupo — agotaron todos los reintentos y no tienen un envío exitoso posterior.
                Los seleccionados se republicarán en todos los grupos donde fallaron.
              </p>
            </div>
          </div>

          {/* Filtro tienda + botón refrescar */}
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-gray-400 shrink-0" />
            <select
              value={filtroTiendaFallos}
              onChange={(e) => setFiltroTiendaFallos(e.target.value)}
              className="text-sm px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500"
            >
              <option value="">Todas las tiendas</option>
              {tiendas.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
            </select>
            <button
              onClick={fetchFallos}
              disabled={loadingFallos}
              className="flex items-center gap-1.5 px-3 py-2 text-sm text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFallos ? 'animate-spin' : ''}`} />
              Refrescar
            </button>
          </div>

          {loadingFallos ? (
            <div className="flex items-center justify-center py-16">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-600" />
            </div>
          ) : (
            <>
              {/* ── Grupo 1: Fallidos reales ── */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3 bg-red-50 border-b border-red-200">
                  <div className="flex items-center gap-2">
                    <XCircle className="w-4 h-4 text-red-500" />
                    <span className="text-sm font-semibold text-red-800">
                      Fallidos reales — {fallosReales.length} producto{fallosReales.length !== 1 ? 's' : ''}
                    </span>
                  </div>
                  {fallosReales.length > 0 && (
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs text-red-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={seleccionadosFallos.size === fallosReales.length && fallosReales.length > 0}
                          onChange={toggleTodosFallos}
                          className="w-3.5 h-3.5 text-red-600 rounded"
                        />
                        Seleccionar todos
                      </label>
                      <button
                        onClick={ejecutarRepublicarFallos}
                        disabled={republicandoFallos || seleccionadosFallos.size === 0}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 text-white text-xs font-medium rounded-lg hover:bg-red-700 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${republicandoFallos ? 'animate-spin' : ''}`} />
                        {republicandoFallos ? 'Encolando...' : `Republicar (${seleccionadosFallos.size})`}
                      </button>
                    </div>
                  )}
                </div>

                {fallosReales.length === 0 ? (
                  <div className="flex flex-col items-center py-10 text-gray-400">
                    <CheckCircle className="w-8 h-8 mb-2 text-green-400" />
                    <p className="text-sm font-medium text-gray-500">Sin fallos reales en las últimas 15 horas</p>
                    <p className="text-xs text-gray-400 mt-1">Todos los productos se publicaron correctamente</p>
                  </div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {fallosReales.map((f) => (
                      <div
                        key={f.key}
                        onClick={() => toggleFallo(f.key)}
                        className={`flex items-start gap-3 px-5 py-3.5 cursor-pointer transition-colors ${seleccionadosFallos.has(f.key) ? 'bg-red-50' : 'hover:bg-gray-50'}`}
                      >
                        {/* Checkbox */}
                        <div className="pt-0.5" onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={seleccionadosFallos.has(f.key)}
                            onChange={() => toggleFallo(f.key)}
                            className="w-4 h-4 text-red-600 rounded"
                          />
                        </div>

                        {/* Info principal */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-gray-900">{f.producto_nombre}</span>
                            <span className="text-xs text-gray-400">—</span>
                            <span className="text-xs text-gray-500">{f.tienda_nombre}</span>
                          </div>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            {/* Tipo de error */}
                            <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${errorTipoCls[f.error_tipo]}`}>
                              {errorTipoLabel[f.error_tipo]}
                            </span>
                            {/* Grupos fallidos */}
                            <span className="text-xs text-gray-500">
                              {f.grupos_fallidos.length} grupo{f.grupos_fallidos.length !== 1 ? 's' : ''} sin publicar
                            </span>
                          </div>
                          {/* Mensaje de error truncado */}
                          {f.error_msg && (
                            <p className="text-xs text-gray-400 mt-0.5 truncate max-w-[420px]" title={f.error_msg}>
                              {f.error_msg}
                            </p>
                          )}
                        </div>

                        {/* Fecha */}
                        <span className="text-xs text-gray-400 shrink-0 hidden sm:block">
                          {formatFecha(f.ultima_fecha)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ── Grupo 2: Enviados con advertencia ── */}
              {advertenciasAgrupadas.length > 0 && (
                <div className="bg-white rounded-xl border border-amber-200 shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between px-5 py-3 bg-amber-50 border-b border-amber-200">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-500" />
                      <span className="text-sm font-semibold text-amber-800">
                        Enviados con advertencia — {advertenciasAgrupadas.length} producto{advertenciasAgrupadas.length !== 1 ? 's' : ''}
                      </span>
                      <span className="text-xs text-amber-600 hidden sm:inline">· Se enviaron pero con algún error registrado</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs text-amber-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={seleccionadosAdvertencia.size === advertenciasAgrupadas.length && advertenciasAgrupadas.length > 0}
                          onChange={toggleTodasAdvertencias}
                          className="w-3.5 h-3.5 text-amber-600 rounded"
                        />
                        Seleccionar todos
                      </label>
                      {seleccionadosAdvertencia.size > 0 && (
                        <button
                          onClick={ejecutarRepublicarAdvertencias}
                          disabled={republicandoAdvertencia}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 text-white text-xs font-medium rounded-lg hover:bg-amber-700 disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${republicandoAdvertencia ? 'animate-spin' : ''}`} />
                          {republicandoAdvertencia ? 'Encolando...' : `Republicar (${seleccionadosAdvertencia.size})`}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="divide-y divide-amber-50">
                    {advertenciasAgrupadas.map((a) => (
                      <div
                        key={a.key}
                        onClick={() => toggleAdvertencia(a.key)}
                        className={`flex items-start gap-3 px-5 py-3.5 cursor-pointer transition-colors ${seleccionadosAdvertencia.has(a.key) ? 'bg-amber-50' : 'hover:bg-gray-50'}`}
                      >
                        {/* Checkbox */}
                        <div className="pt-0.5" onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={seleccionadosAdvertencia.has(a.key)}
                            onChange={() => toggleAdvertencia(a.key)}
                            className="w-4 h-4 text-amber-600 rounded"
                          />
                        </div>
                        {/* Icono enviado */}
                        <CheckCircle className="w-4 h-4 text-green-400 shrink-0 mt-0.5" />
                        {/* Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-gray-900">{a.producto_nombre}</span>
                            <span className="text-xs text-gray-400">—</span>
                            <span className="text-xs text-gray-500">{a.tienda_nombre}</span>
                          </div>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs text-amber-600">
                              {a.grupos_con_advertencia.length} grupo{a.grupos_con_advertencia.length !== 1 ? 's' : ''} con advertencia
                            </span>
                          </div>
                          <p className="text-xs text-amber-500 mt-0.5 truncate max-w-[420px]" title={a.error_msg}>
                            {a.error_msg}
                          </p>
                        </div>
                        <span className="text-xs text-gray-400 shrink-0 hidden sm:block">
                          {a.ultima_fecha ? formatFecha(a.ultima_fecha) : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── TAB: BORRADO SELECTIVO ── */}
      {tab === 'borrar' && (
        <div className="space-y-4">
          <div className="flex gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold mb-1">Borrado selectivo de mensajes</p>
              <p className="text-xs leading-relaxed">
                Solo se muestran mensajes enviados en las últimas 55 horas que aún pueden borrarse de WhatsApp.
                Busca por nombre de producto, selecciona los que quieres eliminar y pulsa "Borrar seleccionados".
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input type="text" placeholder="Buscar por producto (ej: pañal)" value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent" />
            </div>
            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-gray-400 shrink-0" />
              <select value={filtroTiendaBorrar} onChange={(e) => setFiltroTiendaBorrar(e.target.value)}
                className="text-sm px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500">
                <option value="">Todas las tiendas</option>
                {tiendas.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </div>
          </div>
          {seleccionados.size > 0 && (
            <div className="flex items-center justify-between p-3 bg-red-50 border border-red-200 rounded-xl">
              <span className="text-sm font-medium text-red-800">
                {seleccionados.size} mensaje{seleccionados.size > 1 ? 's' : ''} seleccionado{seleccionados.size > 1 ? 's' : ''}
              </span>
              <button onClick={ejecutarBorradoSelectivo} disabled={borrando}
                className="flex items-center gap-1.5 px-4 py-1.5 bg-red-600 text-white text-sm font-medium rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors">
                <Trash2 className="w-3.5 h-3.5" />
                {borrando ? 'Enviando al bot...' : 'Borrar seleccionados'}
              </button>
            </div>
          )}
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            {loadingBorrables ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-600" />
              </div>
            ) : borrablesFiltrados.length === 0 ? (
              <div className="flex flex-col items-center py-12 text-gray-400">
                <Trash2 className="w-8 h-8 mb-2" />
                <p className="text-sm">{busqueda ? `No hay mensajes que coincidan con "${busqueda}"` : 'No hay mensajes borrables en las últimas 55h'}</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-2.5 w-10">
                      <input type="checkbox" checked={seleccionados.size === borrablesFiltrados.length && borrablesFiltrados.length > 0}
                        onChange={toggleTodos} className="w-4 h-4 text-red-600 rounded" />
                    </th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Producto</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden md:table-cell">Tienda</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden lg:table-cell">Grupo</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden sm:table-cell">Enviado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {borrablesFiltrados.map((b) => (
                    <tr key={b.id} onClick={() => toggleSeleccion(b.id)}
                      className={`cursor-pointer transition-colors ${seleccionados.has(b.id) ? 'bg-red-50' : 'hover:bg-gray-50'}`}>
                      <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={seleccionados.has(b.id)} onChange={() => toggleSeleccion(b.id)} className="w-4 h-4 text-red-600 rounded" />
                      </td>
                      <td className="px-4 py-2.5 font-medium text-gray-900">{b.producto_nombre}</td>
                      <td className="px-4 py-2.5 text-gray-500 hidden md:table-cell">{b.tienda_nombre}</td>
                      <td className="px-4 py-2.5 text-gray-400 text-xs hidden lg:table-cell truncate max-w-[140px]">{b.grupo_jid}</td>
                      <td className="px-4 py-2.5 text-xs text-gray-400 hidden sm:table-cell">{b.enviado_at ? formatFecha(b.enviado_at) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {!loadingBorrables && borrablesFiltrados.length > 0 && (
            <p className="text-xs text-gray-400 text-right">
              {borrablesFiltrados.length} mensaje{borrablesFiltrados.length !== 1 ? 's' : ''} borrables encontrados
            </p>
          )}
        </div>
      )}

      {/* ── TAB: REPUBLICAR ── */}
      {tab === 'republicar' && (
        <div className="space-y-4">
          <div className="flex gap-3 p-4 bg-green-50 border border-green-200 rounded-xl text-sm text-green-800">
            <RefreshCw className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold mb-1">Republicar productos en WhatsApp</p>
              <p className="text-xs leading-relaxed">
                Selecciona uno o varios productos y se encolarán para publicarse en todos los grupos activos de su tienda con los delays anti-ban habituales.
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input type="text" placeholder="Buscar por nombre de producto" value={busquedaRep}
                onChange={(e) => setBusquedaRep(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-transparent" />
            </div>
            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-gray-400 shrink-0" />
              <select value={filtroTiendaRep} onChange={(e) => setFiltroTiendaRep(e.target.value)}
                className="text-sm px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500">
                <option value="">Todas las tiendas</option>
                {tiendas.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </div>
          </div>
          {seleccionadosRep.size > 0 && (
            <div className="flex items-center justify-between p-3 bg-green-50 border border-green-200 rounded-xl">
              <span className="text-sm font-medium text-green-800">
                {seleccionadosRep.size} producto{seleccionadosRep.size > 1 ? 's' : ''} seleccionado{seleccionadosRep.size > 1 ? 's' : ''}
              </span>
              <button onClick={ejecutarRepublicar} disabled={republicando}
                className="flex items-center gap-1.5 px-4 py-1.5 bg-green-600 text-white text-sm font-medium rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors">
                <RefreshCw className={`w-3.5 h-3.5 ${republicando ? 'animate-spin' : ''}`} />
                {republicando ? 'Encolando...' : 'Republicar seleccionados'}
              </button>
            </div>
          )}
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            {loadingRepublicables ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-600" />
              </div>
            ) : republicablesFiltrados.length === 0 ? (
              <div className="flex flex-col items-center py-12 text-gray-400">
                <RefreshCw className="w-8 h-8 mb-2" />
                <p className="text-sm">{busquedaRep ? `No hay productos que coincidan con "${busquedaRep}"` : 'No hay productos disponibles'}</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-2.5 w-10">
                      <input type="checkbox" checked={seleccionadosRep.size === republicablesFiltrados.length && republicablesFiltrados.length > 0}
                        onChange={toggleTodosRep} className="w-4 h-4 text-green-600 rounded" />
                    </th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Producto</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden md:table-cell">Tienda</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden sm:table-cell">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {republicablesFiltrados.map((r) => (
                    <tr key={r.id} onClick={() => toggleSeleccionRep(r.id)}
                      className={`cursor-pointer transition-colors ${seleccionadosRep.has(r.id) ? 'bg-green-50' : 'hover:bg-gray-50'}`}>
                      <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={seleccionadosRep.has(r.id)} onChange={() => toggleSeleccionRep(r.id)} className="w-4 h-4 text-green-600 rounded" />
                      </td>
                      <td className="px-4 py-2.5 font-medium text-gray-900">{r.producto_nombre}</td>
                      <td className="px-4 py-2.5 text-gray-500 hidden md:table-cell">{r.tienda_nombre}</td>
                      <td className="px-4 py-2.5 hidden sm:table-cell">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${r.disponible ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                          {r.disponible ? 'Disponible' : 'Agotado'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {!loadingRepublicables && republicablesFiltrados.length > 0 && (
            <p className="text-xs text-gray-400 text-right">
              {republicablesFiltrados.length} producto{republicablesFiltrados.length !== 1 ? 's' : ''} encontrados
            </p>
          )}
        </div>
      )}

      {/* ── TAB: ENVÍOS ── */}
      {tab === 'envios' && (
        <>
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-gray-400" />
            <select value={filtroTienda} onChange={(e) => { setFiltroTienda(e.target.value); setPagina(0); }}
              className="text-sm px-3 py-1.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500">
              <option value="">Todas las tiendas</option>
              {tiendas.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
            </select>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
              </div>
            ) : envios.length === 0 ? (
              <div className="flex flex-col items-center py-12 text-gray-400">
                <Send className="w-8 h-8 mb-2" />
                <p className="text-sm">No hay envíos registrados</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Producto</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden md:table-cell">Tienda</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden lg:table-cell">Grupo</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Estado</th>
                    <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden sm:table-cell">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {envios.map((e) => (
                    <tr key={e.id} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5 font-medium text-gray-900 truncate max-w-[140px]">{e.producto_nombre ?? '—'}</td>
                      <td className="px-4 py-2.5 text-gray-500 hidden md:table-cell">{e.tienda_nombre ?? '—'}</td>
                      <td className="px-4 py-2.5 text-gray-400 text-xs hidden lg:table-cell truncate max-w-[140px]">{e.grupo_jid}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1">
                          {estadoIcon(e.estado)}
                          <span className="text-xs capitalize">{e.estado}</span>
                        </div>
                        {e.error_msg && <p className="text-xs text-red-500 mt-0.5 truncate max-w-[160px]">{e.error_msg}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-gray-400 hidden sm:table-cell">{formatFecha(e.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!loading && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100">
                <button onClick={() => setPagina(p => Math.max(0, p - 1))} disabled={pagina === 0}
                  className="text-xs text-gray-600 hover:text-gray-900 disabled:opacity-40 px-2 py-1 rounded hover:bg-gray-100">
                  ← Anterior
                </button>
                <span className="text-xs text-gray-400">Página {pagina + 1}</span>
                <button onClick={() => setPagina(p => p + 1)}
                  className="text-xs text-gray-600 hover:text-gray-900 px-2 py-1 rounded hover:bg-gray-100">
                  Siguiente →
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* ── TAB: PRECIOS ── */}
      {tab === 'precios' && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
            </div>
          ) : precios.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-gray-400">
              <TrendingUp className="w-8 h-8 mb-2" />
              <p className="text-sm">No hay cambios de precio registrados</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Producto</th>
                  <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Anterior</th>
                  <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Nuevo</th>
                  <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500">Estado</th>
                  <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden sm:table-cell">Publicado WA</th>
                  <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 hidden sm:table-cell">Fecha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {precios.map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50">
                    <td className="px-4 py-2.5 font-medium text-gray-900 truncate max-w-[140px]">{p.producto_nombre ?? '—'}</td>
                    <td className="px-4 py-2.5 text-gray-400 line-through">{p.valor_anterior}</td>
                    <td className="px-4 py-2.5 font-semibold text-gray-900">{p.valor_nuevo}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1">
                        {estadoIcon(p.estado)}
                        <span className="text-xs capitalize">{p.estado}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 hidden sm:table-cell">
                      <span className={`text-xs px-2 py-0.5 rounded-full ${p.publicado_wa ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                        {p.publicado_wa ? 'Sí' : 'Pendiente'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-gray-400 hidden sm:table-cell">{formatFecha(p.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!loading && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100">
              <button onClick={() => setPagina(p => Math.max(0, p - 1))} disabled={pagina === 0}
                className="text-xs text-gray-600 hover:text-gray-900 disabled:opacity-40 px-2 py-1 rounded hover:bg-gray-100">
                ← Anterior
              </button>
              <span className="text-xs text-gray-400">Página {pagina + 1}</span>
              <button onClick={() => setPagina(p => p + 1)}
                className="text-xs text-gray-600 hover:text-gray-900 px-2 py-1 rounded hover:bg-gray-100">
                Siguiente →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
