CREATE UNIQUE INDEX "Schedule_id_examId_key" ON "Schedule"("id","examId");
ALTER TABLE "Application" DROP CONSTRAINT "Application_scheduleId_fkey";
ALTER TABLE "Application" ADD CONSTRAINT "Application_scheduleId_examId_fkey"
  FOREIGN KEY ("scheduleId","examId") REFERENCES "Schedule"("id","examId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Assignment" ADD COLUMN "startsAt" TIMESTAMP(3);
UPDATE "Assignment" a SET "startsAt"=s.date FROM "Schedule" s WHERE s.id=a."scheduleId";
ALTER TABLE "Assignment" ALTER COLUMN "startsAt" SET NOT NULL;
CREATE UNIQUE INDEX "Assignment_roomId_startsAt_seat_key" ON "Assignment"("roomId","startsAt","seat");

CREATE FUNCTION set_assignment_start() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT date INTO NEW."startsAt" FROM "Schedule" WHERE id = NEW."scheduleId" FOR SHARE;
  RETURN NEW;
END;
$$;
CREATE TRIGGER assignment_schedule_start BEFORE INSERT OR UPDATE OF "scheduleId" ON "Assignment"
  FOR EACH ROW EXECUTE FUNCTION set_assignment_start();

CREATE FUNCTION sync_assignment_start() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Assignment" SET "startsAt" = NEW.date WHERE "scheduleId" = NEW.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER schedule_assignment_start AFTER UPDATE OF date ON "Schedule"
  FOR EACH ROW WHEN (OLD.date IS DISTINCT FROM NEW.date) EXECUTE FUNCTION sync_assignment_start();
