UPDATE commitments
SET start_at = strftime('%Y-%m-%dT%H:%M:%fZ', start_at),
    end_at = strftime('%Y-%m-%dT%H:%M:%fZ', end_at)
WHERE start_at NOT LIKE '%.___Z' OR end_at NOT LIKE '%.___Z';
