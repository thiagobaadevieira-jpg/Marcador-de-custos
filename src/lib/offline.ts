import * as db from './db';
import type { User, Expense } from '../types';
import type { Category } from './db';

// ─── Fila de gastos pendentes (IndexedDB) ────────────────────────────────────

const DB_NAME = 'controle-gastos-offline';
const STORE = 'pending-expenses';

export type QueuedExpense = {
  tempId: string;
  requestId?: string;
  data: Omit<Expense, 'id' | 'createdAt' | 'attachmentUrl' | 'pending'>;
  createdAt: string;
};

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'tempId' });
      }
    };
    const timeout = setTimeout(() => reject(new Error("Armazenamento local indisponível.")), 2_000);
    req.onsuccess = () => { clearTimeout(timeout); resolve(req.result); };
    req.onerror = () => { clearTimeout(timeout); reject(req.error); };
    req.onblocked = () => { clearTimeout(timeout); reject(new Error("Armazenamento local bloqueado.")); };
  });
}

export async function queueExpense(
  data: QueuedExpense['data'],
  requestId?: string
): Promise<string> {
  const tempId = requestId ?? crypto.randomUUID();
  const idb = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({
      tempId,
      requestId: requestId ?? tempId,
      data,
      createdAt: new Date().toISOString(),
    } satisfies QueuedExpense);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Não foi possível salvar neste aparelho."));
    tx.onerror = () => reject(tx.error);
  });
  return tempId;
}

export async function getQueued(): Promise<QueuedExpense[]> {
  const idb = await openDB();
  return new Promise((resolve, reject) => {
    const req = idb.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result as QueuedExpense[]);
    req.onerror = () => reject(req.error);
  });
}

async function removeQueued(tempId: string): Promise<void> {
  const idb = await openDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(tempId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Envia todos os gastos pendentes ao Supabase.
 * Erro de rede interrompe — os restantes ficam para a próxima tentativa.
 * Retorna quantos itens foram sincronizados.
 */
export async function flushQueue(userId: string): Promise<number> {
  const queued = await getQueued();
  let synced = 0;
  for (const item of queued) {
    try {
      if (item.data.userId !== userId) continue;
      await db.createExpense(item.data, item.requestId);
      await removeQueued(item.tempId);
      synced++;
    } catch {
      break; // sem rede — tenta de novo no próximo evento 'online'
    }
  }
  return synced;
}

/** Itens da fila convertidos para Expense exibível (badge "Pendente"). */
export async function getQueuedAsExpenses(userId: string): Promise<Expense[]> {
  try {
    const queued = await getQueued();
    return queued.filter(q => q.data.userId === userId).map((q) => ({
      ...q.data,
      id: q.tempId,
      createdAt: q.createdAt,
      attachmentUrl: undefined,
      pending: true,
    }));
  } catch {
    return [];
  }
}

// ─── Snapshot de leitura (localStorage — sem blobs) ───────────────────────────

const SNAPSHOT_KEY = 'offline_snapshot_v1';

type Snapshot = {
  expenses: Expense[];
  categories: Category[];
  users: User[];
  savedAt: string;
};

export function saveSnapshot(expenses: Expense[], categories: Category[], users: User[]): void {
  try {
    localStorage.setItem(
      SNAPSHOT_KEY,
      JSON.stringify({ expenses, categories, users, savedAt: new Date().toISOString() } satisfies Snapshot)
    );
  } catch {
    // localStorage cheio — snapshot é melhor-esforço, não bloqueia o app
  }
}

export function loadSnapshot(): Snapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    return raw ? (JSON.parse(raw) as Snapshot) : null;
  } catch {
    return null;
  }
}

// ─── Cache do perfil do usuário (abre o app sem esperar a rede) ───────────────

const PROFILE_KEY = 'cached_profile_v1';

export function saveCachedProfile(user: User): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(user));
  } catch {
    // melhor-esforço
  }
}

export function loadCachedProfile(): User | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function clearCachedProfile(): void {
  try {
    localStorage.removeItem(PROFILE_KEY);
  } catch {
    // melhor-esforço
  }
}
