.PHONY: build

build: nexus_build_result.yaml

nexus_build_result.yaml:
	@if [ -f nexus_build_result.yaml ]; then \
		echo "nexus_build_result.yaml already exists, skipping build"; \
		exit 0; \
	fi
	yarn install --ignore-scripts && yarn compile
	@echo 'language: typescript' > nexus_build_result.yaml
	@echo 'build_targets:' >> nexus_build_result.yaml
	@echo '  - .' >> nexus_build_result.yaml
	@echo 'installation_script: "yarn install --ignore-scripts && yarn compile"' >> nexus_build_result.yaml
	@echo 'run_test_command: "cd packages/indexer-common && POSTGRES_TEST_HOST=localhost POSTGRES_TEST_DATABASE=indexer_poc POSTGRES_TEST_USERNAME=testuser POSTGRES_TEST_PASSWORD=testpass LOG_LEVEL=error yarn jest --runInBand --verbose src/__tests__/PoC.test.ts"' >> nexus_build_result.yaml
	@echo 'developer_note: ""' >> nexus_build_result.yaml
	@echo 'blocking_error: ""' >> nexus_build_result.yaml
