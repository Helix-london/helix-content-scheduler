import { Redis } from 'ioredis';

// Create a mock Redis implementation for testing environments
class MockRedis {
  private data: Map<string, any> = new Map();

  private deadlines = new Map<string, number>();

  private current(key: string) {
    const deadline = this.deadlines.get(key);
    if (deadline !== undefined && deadline <= Date.now()) {
      this.data.delete(key);
      this.deadlines.delete(key);
    }
    return this.data.get(key);
  }

  async get(key: string) {
    return this.current(key);
  }

  async getdel(key: string) {
    const value = this.current(key);
    this.data.delete(key);
    this.deadlines.delete(key);
    return value ?? null;
  }

  async set(key: string, value: any, ...args: unknown[]) {
    const ex = args.indexOf('EX');
    const seconds = Number(args[ex + 1]);
    this.current(key);
    if (args.includes('NX') && this.data.has(key)) return null;
    if (ex >= 0 && (!Number.isSafeInteger(seconds) || seconds <= 0)) {
      throw new Error('Invalid expiry');
    }
    if (ex >= 0) this.deadlines.set(key, Date.now() + seconds * 1000);
    else this.deadlines.delete(key);
    this.data.set(key, value);
    return 'OK';
  }

  async del(key: string) {
    this.current(key);
    this.deadlines.delete(key);
    return this.data.delete(key) ? 1 : 0;
  }

  async rpush(key: string, value: any) {
    this.data.set(key, [...(this.data.get(key) || []), value]);
    return this.data.get(key).length;
  }

  async lrange(key: string, start: number, end: number) {
    const list = this.data.get(key) || [];
    return list.slice(start, end === -1 ? undefined : end + 1);
  }

  async expire() {
    return 1;
  }

  // Add other Redis methods as needed for your tests
}

// Use real Redis if REDIS_URL is defined, otherwise use MockRedis
export const ioRedis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 10000,
    })
  : (new MockRedis() as unknown as Redis); // Type cast to Redis to maintain interface compatibility
