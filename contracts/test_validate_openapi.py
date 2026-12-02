import os
import tempfile
import unittest
from validate_openapi import validate_openapi_document, validate_openapi_file


class OpenApiValidatorTest(unittest.TestCase):
    def test_repo_api_v1_spec_is_valid(self):
        spec_path = os.path.join(os.path.dirname(__file__), "api-v1.yaml")
        errors = validate_openapi_file(spec_path)
        self.assertEqual(errors, [], f"Expected api-v1.yaml to be valid, got errors: {errors}")

    def test_fails_on_broken_ref(self):
        doc = {
            "openapi": "3.0.3",
            "info": {"title": "Test API", "version": "1.0.0"},
            "paths": {
                "/healthz": {
                    "get": {
                        "responses": {
                            "200": {
                                "description": "OK",
                                "content": {
                                    "application/json": {
                                        "schema": {"$ref": "#/components/schemas/NonExistentSchema"}
                                    }
                                },
                            }
                        }
                    }
                }
            },
            "components": {"schemas": {}},
        }
        errors = validate_openapi_document(doc)
        self.assertTrue(any("NonExistentSchema" in e for e in errors), f"Expected broken $ref error, got {errors}")

    def test_fails_on_invalid_openapi_version_and_path(self):
        doc = {
            "openapi": "2.0",
            "info": {"title": "", "version": "1.0.0"},
            "paths": {
                "missing-leading-slash": {
                    "get": {"responses": {}}
                }
            },
        }
        errors = validate_openapi_document(doc)
        self.assertGreaterEqual(len(errors), 3)

    def test_fails_on_invalid_schema_type(self):
        doc = {
            "openapi": "3.0.3",
            "info": {"title": "Test", "version": "1.0.0"},
            "paths": {
                "/items": {
                    "get": {
                        "responses": {
                            "200": {"description": "OK"}
                        }
                    }
                }
            },
            "components": {
                "schemas": {
                    "BadModel": {"type": "not-a-valid-type"}
                }
            },
        }
        errors = validate_openapi_document(doc)
        self.assertTrue(any("not-a-valid-type" in e for e in errors), f"Expected invalid type error, got {errors}")

    def test_fails_on_invalid_yaml_file(self):
        with tempfile.NamedTemporaryFile("w", suffix=".yaml", delete=False) as tmp:
            tmp.write("openapi: [unclosed\n")
            tmp_path = tmp.name
        try:
            errors = validate_openapi_file(tmp_path)
            self.assertTrue(len(errors) > 0)
        finally:
            os.remove(tmp_path)


if __name__ == "__main__":
    unittest.main()
