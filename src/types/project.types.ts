import { PublicUser } from "./user.types";

/**
 * An uploaded file as it arrives from multer (memory storage).
 */
export interface ProjectFileInput {
    originalname: string,
    mimetype: string,
    buffer: Buffer
}

export interface ProjectInputCreation {
    name: string,
    userId: number,
    /** Friends to invite; they join once they accept. */
    team_mates: number[],
    description: string | null | undefined,
    github_link: string | null | undefined,
    /** YYYY-MM-DD */
    due_to: string | null | undefined,
    files?: ProjectFileInput[]
}

/**
 * Leaving a field out keeps its value, null clears it.
 */
export interface ProjectUpdateInput {
    projectId: number,
    userId: number,
    name?: string,
    description?: string | null,
    github_link?: string | null,
    /** YYYY-MM-DD */
    due_to?: string | null,
    /**
     * The members to keep (owner only); leaving someone out removes them.
     * New people can't be added here — they are invited instead.
     */
    team_mates?: number[],
    /** Files to add. */
    files?: ProjectFileInput[],
    /** Ids of files to delete. */
    removeFileIds?: number[]
}

export interface ProjectRemovalInput {
    projectId: number,
    userId: number
}

export interface ProjectRetrievalInput {
    projectId: number,
    userId: number
}

export interface ProjectFileRetrievalInput {
    projectId: number,
    fileId: number,
    userId: number
}

/**
 * Raw row of the projects table.
 */
export interface ProjectRecord {
    id: number,
    name: string,
    owner: number,
    description: string | null,
    github_link: string | null,
    due_to: Date | null
}

/**
 * Raw row of the project_members table.
 */
export interface ProjectMemberRecord {
    project_id: number,
    user_id: number
}

/**
 * Raw row of the project_files table.
 */
export interface ProjectFileRecord {
    id: number,
    project_id: number,
    name: string,
    mimetype: string,
    data: Buffer,
    uploaded_by: number | null,
    createdat: Date
}

export interface ProjectFile {
    id: number,
    name: string,
    mimetype: string,
    /** Size in bytes. */
    size: number,
    uploadedBy: PublicUser | null,
    createdAt: Date,
    /** File contents, base64 encoded. Only sent when a single file is retrieved. */
    data?: string
}

/**
 * Raw row of the project_invites table.
 */
export interface ProjectInviteRecord {
    id: number,
    project_id: number,
    inviter: number | null,
    invitee: number,
    createdat: Date
}

/** A pending invite as the project's members see it. */
export interface ProjectInvite {
    id: number,
    user: PublicUser,
    invitedBy: PublicUser | null,
    createdAt: Date
}

/** A pending invite as the invited user sees it. */
export interface ReceivedProjectInvite {
    id: number,
    project: {
        id: number,
        name: string,
        description: string | null,
        owner: PublicUser,
        member_count: number
    },
    invitedBy: PublicUser | null,
    createdAt: Date
}

export interface ProjectInviteInput {
    projectId: number,
    userId: number,
    /** Friends of the inviting user. */
    inviteeIds: number[]
}

export interface Project {
    id: number,
    name: string,
    owner: PublicUser,
    /** The other members, without the owner. */
    team_mates: PublicUser[],
    description: string | null,
    github_link: string | null,
    due_to: Date | null,
    /** File list without the contents. */
    files: ProjectFile[],
    /** People invited who haven't answered yet. */
    invites: ProjectInvite[],
    /** Links to outside pages (docs, boards, drives…). */
    links: ProjectLink[]
}

/**
 * Raw row of the project_links table.
 */
export interface ProjectLinkRecord {
    id: number,
    project_id: number,
    label: string,
    url: string,
    added_by: number | null,
    createdat: Date
}

export interface ProjectLink {
    id: number,
    label: string,
    url: string,
    addedBy: PublicUser | null,
    createdAt: Date
}

export interface ProjectLinkInput {
    projectId: number,
    userId: number,
    label: string,
    url: string
}
