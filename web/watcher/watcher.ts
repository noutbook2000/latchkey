// Watches approvals on mainnet and testnet and tells the owners about new ones. It only reads the
// networks: it holds no coins and signs nothing. main.ts runs it, network.ts talks to the servers.
//
// Three things it must not do:
//   - lose an alert: what could not be delivered is kept, and `state` never moves past it;
//   - let strangers silence it: anyone can deploy a coin that claims you approved something, so
//     alerts about such coins have a small limit of their own and never use up the real ones;
//   - tell who is watched: the log is public, so it holds counts only.
import type { Approval, Approve } from '../src/lib/approvals';
import type { Entry } from '../src/lib/watchlist';
import { hasKey, tooMany, unreadKey, welcome, type Post, type Scene } from './message';

export type Network = {
  name: 'mainnet' | 'testnet';
  explorer: string;
  /** Approvals given or changed from this ledger on; null starts a little before now. */
  since: (ledger: number | null) => Promise<{ events: Approve[]; latest: number }>;
  /** What one approval allows right now. */
  look: (e: Approve) => Promise<Approval | 'closed' | 'unread'>;
  /** Is this coin run by Stellar's own asset contract? Then nobody can fake its approvals. */
  isOwnAsset: (token: string) => Promise<boolean>;
};
export type Listed = Entry & { at: number; place: string };
export type State = { list?: string; mainnet?: number; testnet?: number };
type Parts = {
  networks: Network[];
  /** Entries of the list after this place, oldest first. */
  list: (after: string) => Promise<Listed[]>;
  post: (p: Post) => Promise<void>;
  log: (line: string) => void;
};
type Due = { net: Network; e: Approve; tries: number; topics: string[]; said?: { text: Omit<Post, 'topic'>; own: boolean } };

/** ntfy.sh takes 250 free messages a day from one address. Half is for real coins only. */
const MOST_POSTS = 240;
const FOR_REAL_COINS = 120;
/** For one topic in one run. */
const MOST_REAL = 30;
const MOST_OTHER = 5;
const OVERLAP = 5; // ledgers read twice, in case one server is behind another
const FRESH = 2 * 3_600_000; // with no state, entries younger than this get a welcome

export class Watcher {
  /** address → topics */
  readonly watched = new Map<string, Set<string>>();
  private due: Due[] = [];
  private greet: Listed[] = [];
  private posts = 0;
  private readonly start: State;
  private readonly read: State;
  private listAt = '';
  private readonly seen = new Set<string>();
  private readonly told = new Map<string, number>();
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly parts: Parts,
    state: State = {},
  ) {
    this.start = state;
    this.read = { ...state };
  }

  /** Where the next run should begin: just before anything still undelivered. */
  get state(): State {
    const out: State = { ...this.read };
    const [first] = this.greet;
    if (first) out.list = String(BigInt(first.place) - 1n);
    for (const { net, e } of this.due) out[net.name] = Math.min(out[net.name]!, e.ledger - 1);
    return out;
  }

  /** One round. Returns how many messages went out. */
  async pass(): Promise<number> {
    const before = this.posts;
    await this.attempt('the list', () => this.readList());
    await Promise.all(this.parts.networks.map((n) => this.attempt(n.name, () => this.readNetwork(n))));
    await this.attempt('ntfy', () => this.deliver());
    const sent = this.posts - before;
    if (sent) this.parts.log(`${sent} sent, ${this.due.length + this.greet.length} waiting, ${this.watched.size} wallets watched`);
    return sent;
  }

  private async attempt(what: string, work: () => Promise<void>) {
    try {
      await work();
    } catch (e) {
      // Only the kind of error: its text could hold an address.
      this.parts.log(`${what}: no answer (${(e as Error)?.name ?? 'error'}), will try again`);
    }
  }

  private async readList() {
    for (const x of await this.parts.list(this.listAt)) {
      this.listAt = x.place;
      const topics = this.watched.get(x.address) ?? new Set();
      if (x.on) topics.add(x.topic);
      else topics.delete(x.topic);
      if (topics.size) this.watched.set(x.address, topics);
      else this.watched.delete(x.address);
      this.greet = this.greet.filter((g) => g.topic !== x.topic);
      const isNew = this.start.list ? BigInt(x.place) > BigInt(this.start.list) : x.at > Date.now() - FRESH;
      if (x.on && isNew) this.greet.push(x);
      this.read.list = x.place;
    }
  }

  private async readNetwork(net: Network) {
    const last = this.read[net.name];
    const from = last === undefined ? null : Math.max(last - OVERLAP, (this.start[net.name] ?? 0) + 1);
    const { events, latest } = await net.since(from);
    for (const e of events) {
      if (this.seen.has(e.id)) continue;
      this.seen.add(e.id);
      const topics = this.watched.get(e.owner);
      if (!topics) continue;
      if (e.amount > 0n) this.due.push({ net, e, tries: 0, topics: [...topics] });
      else for (const t of topics) this.told.delete(`${t} ${e.token} ${e.spender}`); // closed: the next one is news again
    }
    this.read[net.name] = Math.max(last ?? 0, latest);
  }

  private async deliver() {
    for (const d of [...this.due]) {
      if (await this.tell(d)) this.due.splice(this.due.indexOf(d), 1);
    }
    while (this.greet.length && this.posts < MOST_POSTS - FOR_REAL_COINS) {
      const [x] = this.greet;
      await this.send(x.topic, welcome(x.address));
      this.greet.shift();
    }
  }

  /** True when there is nothing left to do about it. Throws when ntfy doesn't take messages. */
  private async tell(d: Due): Promise<boolean> {
    const { net, e } = d;
    const scene: Scene = { address: e.owner, test: net.name === 'testnet', explorer: net.explorer, tx: e.tx };
    if (!d.said) {
      const answer = await Promise.all([net.look(e), net.isOwnAsset(e.token)]).catch(() => null);
      if (!answer) return false; // this network is not answering: the others don't wait for it
      const [a, own] = answer;
      if (a === 'closed') return true; // used up or taken back within seconds: nobody holds a key
      if (a === 'unread' && ++d.tries < 3) return false;
      if (a !== 'unread') {
        // An app that renews the same key again and again is news once, unless it gets to take more.
        d.topics = d.topics.filter((t) => (this.told.get(`${t} ${e.token} ${e.spender}`) ?? 0) < a.allowance);
      }
      d.said = { text: a === 'unread' ? unreadKey(scene, own) : hasKey(a, scene, own), own };
      for (const t of d.topics) if (a !== 'unread') this.told.set(`${t} ${e.token} ${e.spender}`, a.allowance);
    }
    const { text, own } = d.said;
    while (d.topics.length) {
      const [topic] = d.topics;
      const kind = `${topic} ${own ? 'real' : 'other'}`;
      const n = this.counts.get(kind) ?? 0;
      const most = own ? MOST_REAL : MOST_OTHER;
      const room = this.posts < MOST_POSTS - (own ? 0 : FOR_REAL_COINS);
      if (own && !room) return false; // kept for the next run, which has messages of its own
      if (n <= most && room) await this.send(topic, n < most ? text : tooMany(scene));
      this.counts.set(kind, n + 1);
      d.topics.shift();
    }
    return true;
  }

  private async send(topic: string, text: Omit<Post, 'topic'>) {
    await this.parts.post({ topic, ...text });
    this.posts++;
  }
}
