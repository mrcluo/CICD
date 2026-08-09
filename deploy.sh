#!/bin/bash
set -e
cd /opt/CICD
git pull origin master
docker compose up -d --build
docker image prune -f
echo "deploy ok $(date)"
