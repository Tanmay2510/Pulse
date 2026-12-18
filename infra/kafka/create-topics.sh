#!/bin/bash
# Creates every Earth Pulse Kafka topic. Safe to run many times (--if-not-exists).
set -euo pipefail

BOOTSTRAP="kafka:29092"
TOPICS_BIN="/opt/kafka/bin/kafka-topics.sh"

create() {
  local topic="$1"
  shift
  "$TOPICS_BIN" --bootstrap-server "$BOOTSTRAP" --create --if-not-exists \
    --topic "$topic" --partitions 3 --replication-factor 1 "$@"
}

# Normal topics, each with a dead-letter twin (<topic>.dlq) for messages that keep failing.
for topic in geo.events.raw weather.readings alerts.created briefings.ready demo.events; do
  create "$topic"
  create "$topic.dlq"
done

# Compacted topic: Kafka keeps only the LATEST message for each key (placeId),
# so any service can rebuild the full list of places by reading it from the start.
# The small segment/dirty-ratio settings make compaction happen quickly in local dev.
create places.changes \
  --config cleanup.policy=compact \
  --config min.cleanable.dirty.ratio=0.01 \
  --config segment.ms=60000 \
  --config delete.retention.ms=86400000
create places.changes.dlq

echo "Topics now in Kafka:"
"$TOPICS_BIN" --bootstrap-server "$BOOTSTRAP" --list
