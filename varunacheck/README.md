# VarunaCheck - AI Code Best Practices

![VarunaCheck Logo](icon.png)

AI-powered extension for VSCode that suggests best practices for Python and Apex code using CodeT5.  
Supports local model or API, with auto-corrections and custom guidelines.

## Features
- On-save analysis.
- Underlined suggestions with severities.
- Quick Fixes for auto-correction.
- Custom guidelines via settings.

## Installation
Search **"VarunaCheck"** in VSCode Extensions or install the `.vsix` file.

## Usage
1. Open a Python (`.py`) or Apex (`.cls`) file.
2. Save to trigger analysis.
3. Hover for details; use **Ctrl+.** for fixes.

## Configuration
- `varunacheck.enabled`: Toggle (default: true).
- `varunacheck.apiEndpoint`: API URL (leave empty for local).
- `varunacheck.apiKey`: API token.
- `varunacheck.customGuidelines`: Array of strings for extra prompts  
  *(e.g., `["Prefer list comprehensions"]`)*.

## Customization
Edit the source code for more features (e.g., add languages in `activationEvents`).  
Add custom guidelines in settings to modify prompts without changing code.

---

**Developed by:** Nitesh Bhat

**License:** MIT
