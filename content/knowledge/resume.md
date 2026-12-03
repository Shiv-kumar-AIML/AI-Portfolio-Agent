---
title: Shiv Kumar Resume
---

# Shiv Kumar Resume

SHIV KUMAR
AI-ML Engineer
+91 7027932687
github.com/Shiv-kumar-AIML
in linkedin.com/in/shiv-kumar-85013728a
shiv.aiengineer2025@gmail.com
Yamuna Nagar, Haryana

## About Me
AI-ML Engineer with 1+ year of professional experience building and deploying production-grade Generative AI
applications. Built custom LLM agents (63-tool agent, 35% fewer tokens), hybrid RAG pipelines (0.853 MRR), and
multimodal and real-time speech features, deployed on AWS with Docker. Owns the AI side end to end: architecture,
evaluation, and cost and latency optimization.

## Academic Background

B.TECH CSE SPECIALIZATION IN (AI-ML)
2021 - 2025
JMIETI (KUK UNIVERSITY)

## Skills
ML & Deep Learning Python, Machine Learning, Deep Learning, PyTorch, TensorFlow
Computer Vision YOLOv8, U-Net, ByteTrack, Grounding DINO, OpenCV
NLP & Speech NLTK, STT / TTS, OCR, Local Models (Ollama, HuggingFace open-source models)
GenAI & Agents LLMs, RAG, Embeddings, LangChain Ecosystem, LangGraph, OpenAI Agents SDK
Backend & Databases FastAPI, REST APIs, PostgreSQL, Redis, pgvector, ChromaDB, Graph DB
Cloud & DevOps Docker, Kubernetes, AWS (EC2, RDS, ECR), Nginx, GitHub Actions, Git

## Work Experience

### Mind Roots | Associate AI-ML Developer 11/2025 - Present

#### AI Tradesman - Dexter AI Agent (FastAPI, PostgreSQL, OpenAI API, Docker, AWS)
Architected a hybrid system: modular-monolith API plus the AI agent as a separate FastAPI microservice.
Built Dexter, a 63-tool LLM agent with SSE streaming for quotes and invoices from text, voice, or photos.
Cut tokens 35% (31k to 20k) and LLM cost 21%; reduced dictation first-word time 83% (5.2 s to 0.9 s).
Deployed on AWS (EC2, ECR, RDS) with Docker, Nginx, and GitHub Actions CI/CD.

#### Aureus - AI Trading Academy (FastAPI, PostgreSQL, pgvector, OpenAI API, Docker, AWS)
Built the AI Mentor microservice with hybrid RAG (pgvector + full-text, RRF): Recall@5 of 21/21, MRR 0.853.
Added LLM context routing, long-term memory, and multimodal chart analysis from screenshots.
Replaced paid OpenAI text-to-speech with a local Kokoro model, eliminating per-request speech cost.
Deployed on AWS with Docker Compose (staging and production), Nginx, and GitHub Actions CI/CD.

#### Padel Game Analysis (YOLOv8, PyTorch, OpenCV, Hungarian Algorithm) - POC
Built an end-to-end padel analyzer: YOLO player and ball detection, Hungarian-matching IDs, and hit detection.

### Diginique TechLabs | Summer Intern 07/2024 - 10/2024
Performed exploratory data analysis (EDA) and machine learning work for a recommendation system project.
Worked on a deep learning YOLO model, preparing the dataset for detecting solar panels from drone imagery.
Built Accident Detection System: TensorFlow/Keras CNN classifying CCTV frames as accident or non-accident.

## Personal Projects

### 1. Skedula - AI Meeting Assistant - Currently Working
Tech Stack: Python, FastAPI, RAG, Express, Prisma, PostgreSQL, React, Socket.IO, Docker, Nginx
Built Pimon, an AI assistant that checks team calendars (Google, Microsoft) and finds meeting slots.
Building RAG over each meeting's documents so Pimon joins every session and answers project questions live.
Three services (API, FastAPI AI, React); Pimon tool calls re-check permissions, and changes need approval.
