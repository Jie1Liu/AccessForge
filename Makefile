SHELL := /bin/sh

.PHONY: install dev dev-api build lint typecheck test check compose-up compose-down scanner benchmark

install:
	corepack enable
	pnpm install --frozen-lockfile

dev:
	pnpm dev

dev-api:
	pnpm dev:api

build:
	pnpm build

lint:
	pnpm lint

typecheck:
	pnpm typecheck

test:
	pnpm test

check:
	pnpm check:all

compose-up:
	docker compose up --build

compose-down:
	docker compose down --remove-orphans

scanner:
	pnpm scanner -- $(URL)

benchmark:
	pnpm benchmark
