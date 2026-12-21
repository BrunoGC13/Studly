import { PublicUser } from "./user.types";

export type FriendshipStatus = "pending" | "accepted" | "declined";

/**
 * How another user relates to the current one:
 * "outgoing"/"incoming" are pending requests sent by / to the current user.
 */
export type Relation = "none" | "friends" | "outgoing" | "incoming";

/**
 * Raw row of the friendships table. One row per pair of users.
 */
export interface FriendshipRecord {
    id: number,
    requester: number,
    addressee: number,
    status: FriendshipStatus,
    createdat: Date,
    respondedat: Date | null
}

export interface BrowsedUser extends PublicUser {
    relation: Relation,
    /** The pending request or friendship, when there is one. */
    requestId: number | null
}

export interface UserPage {
    users: BrowsedUser[],
    page: number,
    has_next: boolean
}

export interface Friend extends PublicUser {
    friendshipId: number,
    since: Date | null
}

export interface FriendRequest {
    id: number,
    user: PublicUser,
    createdAt: Date
}

export interface FriendOverview {
    friends: Friend[],
    /** Requests other users sent to you. */
    incoming: FriendRequest[],
    /** Requests you sent that aren't answered yet. */
    outgoing: FriendRequest[]
}

export interface FriendRequestResult {
    id: number,
    relation: Relation,
    user: PublicUser
}
