/**
 * Interface representing a User in PostgreSQL.
 */
export interface IUser {
    id: number;
    name: string;
    email: string;
    password: string; // hashed password
    isverified: boolean;
    resetpasswordtoken?: string | null;
    resetpasswordexpires?: Date | null;
    verificationtoken?: string | null;
    verificationtokenexpires?: Date | null;
    createdat: Date;
    updatedat: Date;
    ai_actions: number
}

/**
 * The parts of a user that are safe to show to other users
 * (no password hash, tokens or email).
 */
export type PublicUser = Pick<IUser, "id" | "name">;

/**
 * Interface representing the input required to create/register a new user.
 */
export interface IUserInput {
    name: string;
    email: string;
    password: string;
}
