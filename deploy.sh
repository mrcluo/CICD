#!/bin/bash
set -e
cd /opt/mini-app
git pull origin main
docker compose up -d --build
docker image prune -f
echo "deploy ok $(date)"
