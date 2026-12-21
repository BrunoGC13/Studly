import { Router, Request, Response } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { fileUpload, uploadedFiles, MAX_PDF_SIZE, MAX_PDFS_AT_ONCE } from "../middleware/upload.middleware";
import { ProjectFileInput } from "../types/project.types";
import WorkService from "../services/project.work.service";
import ActivityService from "../services/project.activity.service";
import {
    CommentAddSchema,
    CommentIdSchema,
    CommentListSchema,
    HistorySchema,
    IdeaCreateSchema,
    IdeaEditSchema,
    IdeaIdSchema,
    IdeaLinkSchema,
    IdeaPlanSchema,
    IdeaStatusSchema,
    IdeaVoteSchema,
    ProjectIdOnlySchema,
    PrototypeCreateSchema,
    PrototypeEditSchema,
    PrototypeFileSchema,
    PrototypeIdSchema,
    PrototypeImageEditSchema,
    PrototypeImageIdSchema,
    PrototypeImagesAddSchema,
    TaskAddSchema,
    TaskDoneSchema,
    TaskIdSchema
} from "../schemas/project-work.schem";

/**
 * Prototypes, ideas board, comments and history of a project. Mounted
 * under /projects next to the project controller.
 *
 * Changing calls answer with the whole board ({ ideas, prototypes }),
 * comment calls with the item's comments.
 */

const router = Router();

const uploadFiles = fileUpload({
    field: "files",
    maxFiles: MAX_PDFS_AT_ONCE,
    maxFileSize: MAX_PDF_SIZE,
    multiple: true
});

/** Images per upload request, and their max size. */
const MAX_IMAGES_AT_ONCE = 20;
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

// The type is checked again on the bytes by the service; this only stops
// obvious non-images early.
const uploadImages = fileUpload({
    field: "images",
    maxFiles: MAX_IMAGES_AT_ONCE,
    maxFileSize: MAX_IMAGE_SIZE,
    multiple: true,
    label: "image",
    accept: (file) => /^image\/(png|jpe?g|gif|webp|avif)$/i.test(file.mimetype),
    rejectMessage: "Only PNG, JPEG, GIF, WebP and AVIF images are supported!"
});

function getFiles(req: Request): ProjectFileInput[] {
    return uploadedFiles(req).map((file) => ({
        originalname: file.originalname,
        mimetype: file.mimetype,
        buffer: file.buffer
    }));
}

const ok = (req: Request, res: Response, msg: string, data: unknown, code = 200) =>
    res.status(code).json(resConstructor(req, false, true, msg, code, { data }));

const user = getAuthenticatedUserId;

/* ---------- Board ---------- */

router.post("/work", authenticateToken, validate(ProjectIdOnlySchema), async (req, res) =>
    ok(req, res, "Retrieved ideas and prototypes", await WorkService.get(req.body.projectId, user(req)))
);

/* ---------- Prototypes ---------- */

// create/edit accept JSON or multipart (files in "files"); parsed here to
// get the coerced values.

router.post("/prototypes/create", authenticateToken, uploadFiles, async (req, res) => {
    const { body } = PrototypeCreateSchema.parse({ body: req.body ?? {} });
    const result = await WorkService.createPrototype({ ...body, userId: user(req), files: getFiles(req) });
    return ok(req, res, "Added prototype!", result, 201);
});

router.put("/prototypes/edit", authenticateToken, uploadFiles, async (req, res) => {
    const { body } = PrototypeEditSchema.parse({ body: req.body ?? {} });
    const result = await WorkService.editPrototype({ ...body, userId: user(req), files: getFiles(req) });
    return ok(req, res, "Saved prototype", result);
});

router.delete("/prototypes/remove", authenticateToken, validate(PrototypeIdSchema), async (req, res) =>
    ok(req, res, "Deleted prototype", await WorkService.removePrototype(req.body.projectId, req.body.prototypeId, user(req)))
);

router.post("/prototypes/file", authenticateToken, validate(PrototypeFileSchema), async (req, res) =>
    ok(req, res, "Retrieved file", await WorkService.prototypeFile(req.body.projectId, req.body.fileId, user(req)))
);

/* ---------- Prototype images ---------- */

router.post("/prototypes/images/add", authenticateToken, uploadImages, async (req, res) => {
    const { body } = PrototypeImagesAddSchema.parse({ body: req.body ?? {} });
    const result = await WorkService.addImages({
        projectId: body.projectId,
        prototypeId: body.prototypeId,
        userId: user(req),
        captions: body.captions,
        images: getFiles(req)
    });
    return ok(req, res, "Added images!", result, 201);
});

router.put("/prototypes/images/edit", authenticateToken, async (req, res) => {
    const { body } = PrototypeImageEditSchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Saved image", await WorkService.editImage({ ...body, userId: user(req) }));
});

router.delete("/prototypes/images/remove", authenticateToken, validate(PrototypeImageIdSchema), async (req, res) =>
    ok(req, res, "Removed image", await WorkService.removeImage(req.body.projectId, req.body.imageId, user(req)))
);

/**
 * The image itself (not JSON), so the browser can show it from a blob.
 * Images never change, so the browser may keep it for a while.
 */
router.post("/prototypes/image", authenticateToken, validate(PrototypeImageIdSchema), async (req, res) => {
    const image = await WorkService.imageData(req.body.projectId, req.body.imageId, user(req));
    res.set({
        "Content-Type": image.mimetype,
        "Content-Length": String(image.data.length),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(image.name)}`,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff"
    });
    return res.status(200).end(image.data);
});

/* ---------- Ideas ---------- */

router.post("/ideas/create", authenticateToken, async (req, res) => {
    const { body } = IdeaCreateSchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Added idea!", await WorkService.createIdea({ ...body, userId: user(req) }), 201);
});

router.put("/ideas/edit", authenticateToken, async (req, res) => {
    const { body } = IdeaEditSchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Saved idea", await WorkService.editIdea({ ...body, userId: user(req) }));
});

router.delete("/ideas/remove", authenticateToken, validate(IdeaIdSchema), async (req, res) =>
    ok(req, res, "Deleted idea", await WorkService.removeIdea(req.body.projectId, req.body.ideaId, user(req)))
);

router.put("/ideas/vote", authenticateToken, validate(IdeaVoteSchema), async (req, res) =>
    ok(req, res, req.body.vote ? "Voted" : "Vote removed", await WorkService.voteIdea(req.body.projectId, req.body.ideaId, user(req), req.body.vote))
);

/** Owner: approve / reject / reopen. Members: in progress / done once approved. */
router.put("/ideas/status", authenticateToken, async (req, res) => {
    const { body } = IdeaStatusSchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Status updated", await WorkService.setIdeaStatus({ ...body, userId: user(req) }));
});

router.put("/ideas/plan", authenticateToken, async (req, res) => {
    const { body } = IdeaPlanSchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Plan saved", await WorkService.setIdeaPlan({ ...body, userId: user(req) }));
});

router.put("/ideas/link", authenticateToken, validate(IdeaLinkSchema), async (req, res) =>
    ok(
        req, res, req.body.linked ? "Linked" : "Unlinked",
        await WorkService.linkIdea(req.body.projectId, req.body.ideaId, req.body.prototypeId, user(req), req.body.linked)
    )
);

/* ---------- Plan checklist ---------- */

router.post("/ideas/tasks/add", authenticateToken, async (req, res) => {
    const { body } = TaskAddSchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Added task", await WorkService.addTask(body.projectId, body.ideaId, user(req), body.kind, body.text), 201);
});

router.put("/ideas/tasks/done", authenticateToken, validate(TaskDoneSchema), async (req, res) =>
    ok(req, res, "Task updated", await WorkService.setTaskDone(req.body.projectId, req.body.taskId, user(req), req.body.done))
);

router.delete("/ideas/tasks/remove", authenticateToken, validate(TaskIdSchema), async (req, res) =>
    ok(req, res, "Removed task", await WorkService.removeTask(req.body.projectId, req.body.taskId, user(req)))
);

/* ---------- Comments ---------- */

router.post("/comments", authenticateToken, validate(CommentListSchema), async (req, res) =>
    ok(req, res, "Retrieved comments", await WorkService.listComments(req.body.projectId, req.body.targetType, req.body.targetId, user(req)))
);

router.post("/comments/add", authenticateToken, async (req, res) => {
    const { body } = CommentAddSchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Comment added", await WorkService.addComment(body.projectId, body.targetType, body.targetId, user(req), body.body), 201);
});

router.delete("/comments/remove", authenticateToken, validate(CommentIdSchema), async (req, res) =>
    ok(req, res, "Comment deleted", await WorkService.removeComment(req.body.projectId, req.body.commentId, user(req)))
);

/* ---------- History ---------- */

/** Newest first; search, filter by person / item type / item / dates; paged with `before`. */
router.post("/history", authenticateToken, async (req, res) => {
    const { body } = HistorySchema.parse({ body: req.body ?? {} });
    return ok(req, res, "Retrieved history", await ActivityService.list({ ...body, userId: user(req) }));
});

/** People who appear in the history, for the person filter. */
router.post("/history/people", authenticateToken, validate(ProjectIdOnlySchema), async (req, res) =>
    ok(req, res, "Retrieved people", await ActivityService.actors(req.body.projectId, user(req)))
);

export default router;
