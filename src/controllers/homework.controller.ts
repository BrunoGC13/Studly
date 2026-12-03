import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { date } from "../middleware/date.middleware";
import { DateFromStringDate } from "../schemas/date.schem";
import {
    HomeworkCreationSchema,
    HomeworkDeletionSchema,
    HomeworkDoneSchema,
    HomeworkEditSchema
} from "../schemas/homework.schem";
import HomeworkService from "../services/homework.service";
import { AppError } from "../util/app.error";

const router = Router();

router.post(
    "/create",
    authenticateToken,
    validate(DateFromStringDate),
    validate(HomeworkCreationSchema),
    async (req, res) => {
        const parsedDate = date(req.body.date, req);

        const result = await HomeworkService.create({
            subjectId: req.body.subjectId,
            date: parsedDate,
            userId: getAuthenticatedUserId(req),
            info: req.body.info
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully added homework!",
                201,
                { data: result }
            )
        );
    }
);

router.delete(
    "/remove",
    authenticateToken,
    validate(HomeworkDeletionSchema),
    async (req, res) => {
        const result = await HomeworkService.remove({
            homeworkId: req.body.homeworkId,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully deleted homework!",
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
    validate(HomeworkEditSchema),
    async (req, res) => {
        const parsedDate = date(req.body.date, req);

        const result = await HomeworkService.edit({
            homeworkId: req.body.homeworkId,
            subjectId: req.body.subjectId,
            date: parsedDate,
            userId: getAuthenticatedUserId(req),
            info: req.body.info,
            done: req.body.done
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully edited homework!",
                201,
                { data: result }
            )
        );
    }
);

router.put(
    "/done",
    authenticateToken,
    validate(HomeworkDoneSchema),
    async (req, res) => {
        const result = await HomeworkService.setDone({
            homeworkId: req.body.homeworkId,
            done: req.body.done,
            userId: getAuthenticatedUserId(req)
        });

        if (!result) {
            throw new AppError("No matching homework found!", 404);
        }

        return res.status(200).json(
            resConstructor(
                req,
                false,
                true,
                req.body.done ? "Marked homework as done!" : "Marked homework as open!",
                200,
                { data: result }
            )
        );
    }
);

router.post("/get", authenticateToken, async (req, res) => {
    const result = await HomeworkService.get({
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(
            req,
            false,
            true,
            "Got homework",
            200,
            { data: result }
        )
    );
});

export default router;