import { PublicUser } from "./user.types";
import { ProjectFileInput } from "./project.types";

/* ---------- Prototypes ---------- */

export const PROTOTYPE_STATUSES = ["draft", "testing", "approved", "discarded"] as const;
export type PrototypeStatus = typeof PROTOTYPE_STATUSES[number];

export interface PrototypeFile {
    id: number,
    name: string,
    mimetype: string,
    /** Size in bytes. */
    size: number,
    uploadedBy: PublicUser | null,
    createdAt: Date,
    /** Contents, base64 encoded. Only sent when a single file is retrieved. */
    data?: string
}

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"] as const;
export type ImageType = typeof IMAGE_TYPES[number];

/** An image in a prototype's gallery (without its bytes). */
export interface PrototypeImage {
    id: number,
    name: string,
    mimetype: ImageType,
    /** Size in bytes. */
    size: number,
    caption: string | null,
    uploadedBy: PublicUser | null,
    createdAt: Date
}

export interface PrototypeImageInput {
    projectId: number,
    prototypeId: number,
    userId: number,
    images: ProjectFileInput[],
    /** Optional captions, in the same order as the images. */
    captions?: (string | null)[]
}

export interface PrototypeImageEditInput {
    projectId: number,
    imageId: number,
    userId: number,
    /** null clears it, left out keeps it. */
    caption?: string | null,
    /** Make this the first image of the gallery. */
    cover?: boolean
}

export interface Prototype {
    id: number,
    /** 1, 2, 3… per project. */
    version: number,
    title: string,
    notes: string | null,
    status: PrototypeStatus,
    link: string | null,
    createdBy: PublicUser | null,
    createdAt: Date,
    updatedAt: Date,
    files: PrototypeFile[],
    /** Gallery in display order; the first one is the cover. */
    images: PrototypeImage[],
    /** Ideas this prototype implements or tries out. */
    ideaIds: number[],
    commentCount: number
}

export interface PrototypeCreateInput {
    projectId: number,
    userId: number,
    title: string,
    notes?: string | null,
    status?: PrototypeStatus,
    link?: string | null,
    ideaIds?: number[],
    files?: ProjectFileInput[]
}

/** Leaving a field out keeps it, null clears it. */
export interface PrototypeEditInput {
    projectId: number,
    prototypeId: number,
    userId: number,
    title?: string,
    notes?: string | null,
    status?: PrototypeStatus,
    link?: string | null,
    /** Replaces the linked ideas. */
    ideaIds?: number[],
    files?: ProjectFileInput[],
    removeFileIds?: number[]
}

/* ---------- Ideas ---------- */

export const IDEA_STATUSES = ["open", "approved", "in_progress", "done", "rejected"] as const;
export type IdeaStatus = typeof IDEA_STATUSES[number];

export const TASK_KINDS = ["implement", "test"] as const;
export type TaskKind = typeof TASK_KINDS[number];

export interface IdeaTask {
    id: number,
    kind: TaskKind,
    text: string,
    done: boolean,
    doneBy: PublicUser | null,
    doneAt: Date | null,
    createdBy: PublicUser | null
}

export interface Idea {
    id: number,
    title: string,
    description: string | null,
    status: IdeaStatus,
    implementationPlan: string | null,
    testPlan: string | null,
    decidedBy: PublicUser | null,
    decidedAt: Date | null,
    decisionNote: string | null,
    createdBy: PublicUser | null,
    createdAt: Date,
    updatedAt: Date,
    votes: number,
    /** Whether the requesting user voted for it. */
    voted: boolean,
    tasks: IdeaTask[],
    /** Prototypes linked to this idea. */
    prototypeIds: number[],
    commentCount: number
}

export interface IdeaCreateInput {
    projectId: number,
    userId: number,
    title: string,
    description?: string | null
}

export interface IdeaEditInput {
    projectId: number,
    ideaId: number,
    userId: number,
    title?: string,
    description?: string | null
}

export interface IdeaStatusInput {
    projectId: number,
    ideaId: number,
    userId: number,
    status: IdeaStatus,
    note?: string | null
}

export interface IdeaPlanInput {
    projectId: number,
    ideaId: number,
    userId: number,
    implementationPlan?: string | null,
    testPlan?: string | null
}

/** Ideas and prototypes of one project, as the board shows them. */
export interface ProjectWork {
    ideas: Idea[],
    prototypes: Prototype[]
}

/* ---------- Comments ---------- */

export const COMMENT_TARGETS = ["idea", "prototype"] as const;
export type CommentTarget = typeof COMMENT_TARGETS[number];

export interface ProjectComment {
    id: number,
    body: string,
    author: PublicUser | null,
    createdAt: Date
}

/* ---------- History ---------- */

export type ActivityTargetType = "project" | "member" | "invite" | "file" | "link" | "prototype" | "idea" | "task" | "comment";

export interface ActivityInput {
    projectId: number,
    actorId: number,
    /** e.g. "prototype.created". */
    action: string,
    targetType?: ActivityTargetType,
    targetId?: number,
    targetLabel?: string,
    summary?: string
}

export interface ActivityEntry {
    id: number,
    actor: PublicUser | null,
    action: string,
    targetType: ActivityTargetType | null,
    targetId: number | null,
    targetLabel: string | null,
    summary: string | null,
    createdAt: Date
}

export interface ActivityQuery {
    projectId: number,
    userId: number,
    /** Searches person, action, item name and summary. */
    q?: string,
    actorId?: number,
    targetType?: ActivityTargetType,
    /** Only together with targetType: the history of one item. */
    targetId?: number,
    /** YYYY-MM-DD, inclusive. */
    from?: string,
    to?: string,
    /** Id of the last entry of the previous page. */
    before?: number,
    limit?: number
}

export interface ActivityPage {
    entries: ActivityEntry[],
    /** Pass as `before` to get the next page; null on the last page. */
    nextCursor: number | null
}
