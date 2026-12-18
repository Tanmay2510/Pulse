import { Schema, isValidObjectId, type Connection } from "mongoose";

/** A user as auth-service sees it (including the password hash, which never leaves this service). */
export interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

/** What the outside world may see about a user. */
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export function toPublicUser(user: UserRecord): PublicUser {
  return { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt.toISOString() };
}

export class DuplicateEmailError extends Error {
  override name = "DuplicateEmailError";
}

/** Where users are stored. MongoDB in real life, a simple Map in tests. */
export interface UserRepo {
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  /** Throws DuplicateEmailError if the email is already registered. */
  create(input: { name: string; email: string; passwordHash: string }): Promise<UserRecord>;
}

interface UserDoc {
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

const userSchema = new Schema<UserDoc>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    passwordHash: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

/** The MongoDB version of UserRepo (collection `users` in database `ep_auth`). */
export async function mongoUserRepo(connection: Connection): Promise<UserRepo> {
  const User = connection.model<UserDoc>("User", userSchema, "users");
  await User.createIndexes(); // makes sure the unique email index exists

  const toRecord = (doc: { _id: unknown } & UserDoc): UserRecord => ({
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    passwordHash: doc.passwordHash,
    createdAt: doc.createdAt,
  });

  return {
    async findByEmail(email) {
      const doc = await User.findOne({ email: email.toLowerCase() }).lean();
      return doc ? toRecord(doc) : null;
    },
    async findById(id) {
      if (!isValidObjectId(id)) return null;
      const doc = await User.findById(id).lean();
      return doc ? toRecord(doc) : null;
    },
    async create(input) {
      try {
        const doc = await User.create(input);
        return toRecord(doc.toObject());
      } catch (error) {
        // 11000 = MongoDB's "duplicate key" error, from the unique email index.
        if ((error as { code?: number }).code === 11000) throw new DuplicateEmailError(input.email);
        throw error;
      }
    },
  };
}
