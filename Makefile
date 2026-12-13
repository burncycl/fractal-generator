# Thin convenience wrapper around the npm scripts.
# package.json remains the single source of truth — every target just delegates to npm.
# Run `make help` to list targets.

.PHONY: help setup dev build preview deploy test test-unit test-golden watch clean

help:             ## List available targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| sort \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

setup:            ## First-run: install deps + Playwright Chromium (needed for golden tests)
	npm install
	npx playwright install chromium

dev:              ## Start the Vite dev server at http://localhost:5173
	npm run dev

build:            ## Type-check (tsc --noEmit) + production build to dist/
	npm run build

preview: build    ## Build, then serve the production bundle locally
	npm run preview

deploy: build     ## Build, then restart the live site so it serves the new build (asks for sudo)
	sudo systemctl restart fractal-generator
	@systemctl is-active fractal-generator

test:             ## Full gate: unit tests + golden-image tests
	npm run test

test-unit:        ## Vitest unit tests only
	npm run test:unit

test-golden:      ## Playwright golden-image tests only
	npm run test:golden

watch:            ## Vitest in watch mode
	npm run test:watch

clean:            ## Remove the build output (dist/)
	rm -rf dist
