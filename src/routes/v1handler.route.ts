import Router from "express";

import userController from "../controllers/user.controller";
import subjectsController from "../controllers/subject.controller";
import homeworkController from "../controllers/homework.controller";
import examsController from "../controllers/exam.controller";
import pdfController from "../controllers/pdf.controller";
import aiController from "../controllers/ai.controller";
import projectController from "../controllers/project.controller";
import projectWorkController from "../controllers/project-work.controller";
import summaryController from "../controllers/summary.controller";
import quizController from "../controllers/quiz.controller";
import friendController from "../controllers/friend.controller";

const router = Router();

router.use("/user", userController);
router.use("/homework", homeworkController);
router.use("/exams", examsController);
router.use("/subjects", subjectsController);
router.use("/worksheets", pdfController);
router.use("/ai", aiController);
router.use("/projects", projectController);
router.use("/projects", projectWorkController);
router.use("/summaries", summaryController);
router.use("/quizzes", quizController);
router.use("/friends", friendController);

export default router;

