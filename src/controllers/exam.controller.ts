import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { DateFromStringDate } from "../schemas/date.schem";
import { date } from "../middleware/date.middleware";
import {
    ExamCreationSchem,
    ExamEditSchema,
    ExamRemovalScheme
} from "../schemas/exam.schem";
import ExamService from "../services/exam.service";

const router = Router();

router.post(
    "/create",
    authenticateToken,
    validate(DateFromStringDate),
    validate(ExamCreationSchem),
    async (req, res) => {
        const parsedDate = date(req.body.date, req);

        const result = await ExamService.create({
            name: req.body.name,
            subjectId: req.body.subjectId,
            date: parsedDate,
            userId: getAuthenticatedUserId(req),
            topics: req.body.topics
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully added exam!",
                201,
                { data: result }
            )
        );
    }
);

router.delete(
    "/delete",
    authenticateToken,
    validate(ExamRemovalScheme),
    async (req, res) => {
        const result = await ExamService.remove({
            examId: req.body.examId,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully removed exam!",
                201,
                { data: result }
            )
        );
    }
);

router.put(
    "/edit",
    authenticateToken,
    validate(DateFromStringDate),
    validate(ExamEditSchema),
    async (req, res) => {
        const parsedDate = date(req.body.date, req);

        const result = await ExamService.edit({
            examId: req.body.examId,
            name: req.body.name,
            date: parsedDate,
            userId: getAuthenticatedUserId(req),
            topics: req.body.topics
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully edited exam!",
                201,
                { data: result }
            )
        );
    }
);

router.post("/get", authenticateToken, async (req, res) => {
    const result = await ExamService.get({
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(
            req,
            false,
            true,
            "Successfully got exams!",
            200,
            { data: result }
        )
    );
});

export default router;