ALTER TABLE task_drafts ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';

UPDATE task_drafts
SET tags = (
  SELECT json_array(lower(trim(areas.display_name)))
  FROM areas
  WHERE areas.id = task_drafts.area_id
    AND areas.is_default = 0
    AND trim(areas.display_name) <> ''
)
WHERE area_id IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM areas
    WHERE areas.id = task_drafts.area_id
      AND areas.is_default = 0
      AND trim(areas.display_name) <> ''
  );

UPDATE tasks
SET tags = (
  SELECT json_array(lower(trim(areas.display_name)))
  FROM areas
  WHERE areas.id = tasks.area_id
    AND areas.is_default = 0
    AND trim(areas.display_name) <> ''
)
WHERE area_id IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM areas
    WHERE areas.id = tasks.area_id
      AND areas.is_default = 0
      AND trim(areas.display_name) <> ''
  );
