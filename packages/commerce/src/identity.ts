import { hash, verify } from '@node-rs/argon2';
import type { Db } from '@twiggy/db';
import { MAX_KM_FROM_CENTRE, deliveryProblem, type City, type Diet, type EvalProfile, type Profile, type ProfilePatch, type Signup } from '@twiggy/contracts';
import { DomainError, distanceKm, normaliseAllergens, toPaise, toRupees, type Point } from './rules.ts';
import { randomToken, sha256, systemClock, type Clock } from './service.ts';

export type CredentialKind = 'session' | 'api' | 'genie';
export interface Principal { userId: string; digest: string; kind: CredentialKind }

const TTL_MS: Record<CredentialKind, number> = { session: 7 * 86_400_000, api: 86_400_000, genie: 3 * 60_000 };
/** The server decides this. The page runs the same check only to tell the customer sooner. */
function assertAddressIn(city: City, address: string, saved?: { address: string; city: City }) {
  const problem = deliveryProblem(address, city, saved);
  if (problem) throw new DomainError('INVALID_INPUT', problem, { field: 'address' });
}

export class Identity {
  private readonly centres = new Map<string, Point>();
  constructor(private readonly db: Db, private readonly clock: Clock = systemClock) {}

  /** Deterministic test address: the mean of the city's restaurant coordinates. */
  async cityCentre(city: City): Promise<Point> {
    const cached = this.centres.get(city);
    if (cached) return cached;
    const rows = await this.db.restaurant.findMany({ where: { city, id: { startsWith: 'R' } }, select: { lat: true, lng: true }, orderBy: { id: 'asc' } });
    if (!rows.length) throw new DomainError('UNAVAILABLE', 'The catalogue is not loaded yet.');
    const mean = (key: 'lat' | 'lng') => Number((rows.reduce((s, r) => s + r[key], 0) / rows.length).toFixed(5));
    const centre = { lat: mean('lat'), lng: mean('lng') };
    this.centres.set(city, centre);
    return centre;
  }

  private async assertNearCity(point: Point, city: City) {
    if (distanceKm(point, await this.cityCentre(city)) > MAX_KM_FROM_CENTRE) {
      throw new DomainError('INVALID_INPUT', `The map pin is not in ${city}.`, { field: 'lat' });
    }
  }

  private async issue(userId: string, kind: CredentialKind): Promise<string> {
    const token = randomToken();
    await this.db.credential.create({
      data: { digest: sha256(token), userId, kind, expiresAt: new Date(this.clock.now().getTime() + TTL_MS[kind]) },
    });
    return token;
  }

  async createEvalUser(p: EvalProfile): Promise<string> {
    const allergens = normaliseAllergens(p.allergens);
    const centre = await this.cityCentre(p.city);
    const user = await this.db.user.create({
      data: {
        profile: { create: { diet: p.diet, allergens, city: p.city, address: `Simulated test address, ${p.city}`, ...centre, budgetPaise: toPaise(p.budget) } },
        carts: { create: {} },
      },
    });
    return this.issue(user.id, 'api');
  }

  async signup(s: Signup): Promise<string> {
    const allergens = normaliseAllergens(s.allergens);
    assertAddressIn(s.city, s.address);
    await this.assertNearCity(s, s.city);
    const passwordHash = await hash(s.password);
    try {
      const user = await this.db.user.create({
        data: {
          email: s.email, passwordHash,
          profile: { create: { diet: s.diet, allergens, city: s.city, address: s.address, lat: s.lat, lng: s.lng, budgetPaise: toPaise(s.budget), autoOrder: s.auto_order } },
          carts: { create: {} },
        },
      });
      return await this.issue(user.id, 'session');
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'P2002') {
        throw new DomainError('CONFLICT', 'An account with that email already exists. Log in instead.');
      }
      throw e;
    }
  }

  async login(email: string, password: string): Promise<string> {
    const user = await this.db.user.findUnique({ where: { email } });
    // Hash either way so timing does not reveal which emails exist.
    const ok = user?.passwordHash ? await verify(user.passwordHash, password) : (await hash(password), false);
    if (!user || !ok) throw new DomainError('UNAUTHENTICATED', 'Email or password is incorrect.');
    return this.issue(user.id, 'session');
  }

  async authenticate(token: string | undefined): Promise<Principal | null> {
    if (!token || token.length > 200) return null;
    const row = await this.db.credential.findUnique({ where: { digest: sha256(token) } });
    if (!row || row.revokedAt || row.expiresAt <= this.clock.now()) return null;
    return { userId: row.userId, digest: row.digest, kind: row.kind as CredentialKind };
  }

  async revoke(digest: string): Promise<void> {
    await this.db.credential.updateMany({ where: { digest, revokedAt: null }, data: { revokedAt: this.clock.now() } });
  }

  /** Short-lived bearer for one chat turn, always revoked afterwards. */
  async withTurnToken<T>(userId: string, use: (token: string) => Promise<T>): Promise<T> {
    const token = await this.issue(userId, 'genie');
    try {
      return await use(token);
    } finally {
      await this.db.credential.deleteMany({ where: { digest: sha256(token) } });
    }
  }

  async profile(userId: string): Promise<Profile> {
    const p = await this.db.profile.findUnique({ where: { userId } });
    if (!p) throw new DomainError('NOT_FOUND', 'Profile not found.');
    return {
      version: p.version, diet: p.diet as Diet, allergens: p.allergens as Profile['allergens'], city: p.city as City,
      budget: toRupees(p.budgetPaise), address: p.address, lat: p.lat, lng: p.lng, auto_order: p.autoOrder,
    };
  }

  async updateProfile(userId: string, patch: ProfilePatch): Promise<Profile> {
    const moved = patch.city !== undefined || patch.lat !== undefined || patch.lng !== undefined;
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const p = await tx.profile.findUniqueOrThrow({ where: { userId } });
      if (patch.city && patch.city !== p.city && (patch.lat === undefined || patch.lng === undefined || !patch.address)) {
        throw new DomainError('INVALID_INPUT', 'Changing city needs a new address and map pin.', { field: 'address' });
      }
      if (patch.city || patch.address) assertAddressIn((patch.city ?? p.city) as City, patch.address ?? p.address, { address: p.address, city: p.city as City });
      if (moved) await this.assertNearCity({ lat: patch.lat ?? p.lat, lng: patch.lng ?? p.lng }, (patch.city ?? p.city) as City);
      const { budget, allergens, auto_order, ...rest } = patch;
      await tx.profile.update({
        where: { userId },
        data: {
          ...rest,
          ...(budget === undefined ? {} : { budgetPaise: toPaise(budget) }),
          ...(allergens === undefined ? {} : { allergens: normaliseAllergens(allergens) }),
          ...(auto_order === undefined ? {} : { autoOrder: auto_order }),
          // The version guards the food rules and the address of a bill. Auto-order is read afresh on every turn instead.
          ...(Object.keys(patch).every((k) => k === 'auto_order') ? {} : { version: { increment: 1 } }),
        },
      });
    });
    return this.profile(userId);
  }
}
