import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import SummaryService from "../services/summary.service";
import AIService from "../services/ai.service";
import UserService from "../services/user.service";
import StudyChatService from "../services/study-chat.service";
import { AppError } from "../util/app.error";
import {
    SummaryChatSchema,
    SummaryChatSendSchema,
    SummaryEditSchema,
    SummaryIdSchema,
    SummaryReviseSchema,
    SummarySaveSchema
} from "../schemas/saved.schem";

const router = Router();

/** Saves a summary (from /ai/summary, /ai/exam-summary or written by hand). */
router.post("/save", authenticateToken, async (req, res) => {
    const { body } = SummarySaveSchema.parse({ body: req.body ?? {} });

    const result = await SummaryService.save({ ...body, userId: getAuthenticatedUserId(req) });

    return res.status(201).json(
        resConstructor(req, false, true, "Successfully saved summary!", 201, { data: result })
    );
});

/** Every saved summary, without the content. */
router.post("/get", authenticateToken, async (req, res) => {
    const result = await SummaryService.get(getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved summaries", 200, { data: result })
    );
});

/** One summary with its content. */
router.post("/details", authenticateToken, validate(SummaryIdSchema), async (req, res) => {
    const result = await SummaryService.getSpecific({
        id: req.body.summaryId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved summary", 200, { data: result })
    );
});

router.put("/edit", authenticateToken, async (req, res) => {
    const { body } = SummaryEditSchema.parse({ body: req.body ?? {} });

    const result = await SummaryService.edit({ ...body, userId: getAuthenticatedUserId(req) });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully edited summary!", 200, { data: result })
    );
});

router.delete("/remove", authenticateToken, validate(SummaryIdSchema), async (req, res) => {
    await SummaryService.remove({
        id: req.body.summaryId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully deleted summary!", 200)
    );
});

/* ---------- Changing with AI ---------- */

/**
 * Applies a requested change with AI and returns the new text WITHOUT
 * saving it: the student previews it and saves it with /edit. One AI action.
 */
router.post("/revise", authenticateToken, async (req, res) => {
    const { body } = SummaryReviseSchema.parse({ body: req.body ?? {} });
    const userId = getAuthenticatedUserId(req);

    const [summary, user] = await Promise.all([
        SummaryService.getSpecific({ id: body.summaryId, userId }),
        UserService.getUserById(userId)
    ]);
    if (!user) throw new AppError("No user found!", 404);

    const result = await AIService.reviseSummary(user, summary.title, summary.content ?? "", body.instruction);

    return res.status(200).json(
        resConstructor(req, false, true, "Here's the changed summary", 200, { data: result })
    );
});

/* ---------- Chat about the summary ---------- */

router.post("/chat", authenticateToken, validate(SummaryChatSchema), async (req, res) => {
    const result = await StudyChatService.list(getAuthenticatedUserId(req), "summary", req.body.summaryId);
    return res.status(200).json(resConstructor(req, false, true, "Retrieved chat", 200, { data: result }));
});

router.post("/chat/send", authenticateToken, async (req, res) => {
    const { body } = SummaryChatSendSchema.parse({ body: req.body ?? {} });
    const result = await StudyChatService.send(getAuthenticatedUserId(req), "summary", body.summaryId, body.message);
    return res.status(200).json(resConstructor(req, false, true, "Answered", 200, { data: result }));
});

router.delete("/chat/clear", authenticateToken, validate(SummaryChatSchema), async (req, res) => {
    const result = await StudyChatService.clear(getAuthenticatedUserId(req), "summary", req.body.summaryId);
    return res.status(200).json(resConstructor(req, false, true, "Chat cleared", 200, { data: result }));
});

export default router;
