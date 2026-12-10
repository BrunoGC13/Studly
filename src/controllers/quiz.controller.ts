import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import QuizService from "../services/quiz.service";
import { QuizAttemptSchema, QuizEditSchema, QuizIdSchema, QuizSaveSchema } from "../schemas/saved.schem";

const router = Router();

/** Saves a quiz (from /ai/quiz or written by hand). */
router.post("/save", authenticateToken, async (req, res) => {
    const { body } = QuizSaveSchema.parse({ body: req.body ?? {} });

    const result = await QuizService.save({ ...body, userId: getAuthenticatedUserId(req) });

    return res.status(201).json(
        resConstructor(req, false, true, "Successfully saved quiz!", 201, { data: result })
    );
});

/** Every saved quiz, without the questions. */
router.post("/get", authenticateToken, async (req, res) => {
    const result = await QuizService.get(getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved quizzes", 200, { data: result })
    );
});

/** One quiz with its questions. */
router.post("/details", authenticateToken, validate(QuizIdSchema), async (req, res) => {
    const result = await QuizService.getSpecific({
        id: req.body.quizId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved quiz", 200, { data: result })
    );
});

router.put("/edit", authenticateToken, async (req, res) => {
    const { body } = QuizEditSchema.parse({ body: req.body ?? {} });

    const result = await QuizService.edit({ ...body, userId: getAuthenticatedUserId(req) });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully edited quiz!", 200, { data: result })
    );
});

/** Records the score of one finished round. */
router.post("/attempt", authenticateToken, validate(QuizAttemptSchema), async (req, res) => {
    const result = await QuizService.addAttempt({
        quizId: req.body.quizId,
        score: req.body.score,
        total: req.body.total,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Saved attempt", 200, { data: result })
    );
});

router.delete("/remove", authenticateToken, validate(QuizIdSchema), async (req, res) => {
    await QuizService.remove({
        id: req.body.quizId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully deleted quiz!", 200)
    );
});

export default router;
