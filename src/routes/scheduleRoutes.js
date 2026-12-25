import { Router } from "express";
import {
  calendar, createSchedule, deleteSchedule, getSchedule, listSchedules, retrySchedule, updateSchedule,
} from "../controllers/scheduleController.js";
import { validate } from "../middleware/validationMiddleware.js";
import { calendarQuery, createScheduleInput, idParams, pagination, scheduleInput } from "../validations/schemas.js";

export const scheduleRoutes = Router();
scheduleRoutes.route("/").get(validate(pagination, "query"), listSchedules)
  .post(validate(createScheduleInput), createSchedule);
scheduleRoutes.get("/calendar", validate(calendarQuery, "query"), calendar);
scheduleRoutes.route("/:id")
  .all(validate(idParams, "params"))
  .get(getSchedule)
  .put(validate(scheduleInput), updateSchedule)
  .delete(deleteSchedule);
scheduleRoutes.post("/:id/retry", validate(idParams, "params"), retrySchedule);
