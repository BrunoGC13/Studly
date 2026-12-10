import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import SummaryService from "../services/summary.service";
import { SummaryEditSchema, SummaryIdSchema, SummarySaveSchema } from "../schemas/saved.schem";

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

export default router;
