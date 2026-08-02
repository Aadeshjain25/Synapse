# Synapse Domain

## Core Entities

- User
- Organization
- Repository
- Repository Scan
- Branch
- Commit
- Pull Request
- File
- Folder
- Function
- Class
- API Endpoint
- Dependency
- Knowledge Node

## Relationships

Organization
    -> Users

Organization
    -> Repositories

Repository
    -> Branches

Repository
    -> Files

File
    -> Functions

Function
    -> Dependencies